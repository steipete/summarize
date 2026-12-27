import { Readability } from "@mozilla/readability";
import { Parser, Tokenizer } from "htmlparser2";
import { parseHTML } from "linkedom";

const HEAD_CONTENT_TAGS = new Set([
  "base",
  "basefont",
  "bgsound",
  "link",
  "meta",
  "noframes",
  "script",
  "style",
  "template",
  "title",
]);

// Readability still scans descendants and recursively cleans nested containers.
const MAX_HTML_DEPTH = 256;

// Keep XML parsing in the same bundle as the HTML parser. Bound the parser stack
// and let callers discard partial matches when an oversized nesting depth stops the scan.
export function walkXml(
  source: string,
  handlers: {
    open(path: readonly string[], attributes: Record<string, string>): void;
    text(path: readonly string[], text: string): void;
    close(path: readonly string[]): void;
  },
): boolean {
  const path: string[] = [];
  const attributesSeen = new Set<string>();
  const closingTagEnd = /\s*>/y;
  let complete = true;
  const parser = new Parser(
    {
      onopentagname() {
        attributesSeen.clear();
      },
      onattribute(name, _value, quote) {
        if (!quote || attributesSeen.has(name)) complete = false;
        attributesSeen.add(name);
      },
      onopentag(name, attributes) {
        if (path.length >= MAX_HTML_DEPTH) {
          complete = false;
          parser.pause();
          return;
        }
        path.push(name);
        handlers.open(path, attributes);
      },
      ontext(text) {
        handlers.text(path, text);
      },
      onclosetag(_name, implied) {
        // The parser also closes outstanding elements at EOF. Only a self-closing
        // element may omit its end tag in a complete XML feed.
        if (implied) {
          if (parser.startIndex === parser.endIndex || source[parser.endIndex - 1] !== "/")
            complete = false;
        } else {
          // htmlparser2 reports the first space or ">" after the closing name.
          closingTagEnd.lastIndex = parser.endIndex;
          if (!closingTagEnd.test(source)) complete = false;
        }
        handlers.close(path);
        path.pop();
      },
    },
    { xmlMode: true, lowerCaseTags: true, lowerCaseAttributeNames: true },
  );
  parser.end(source);
  return complete;
}

export function readArticle(document: Document) {
  return new Readability(document).parse();
}

function exceedsDomDepth(source: string): boolean {
  let depth = 0;
  let exceeded = false;
  const parser = new Parser(
    {
      onopentagname() {
        if (++depth > MAX_HTML_DEPTH) {
          exceeded = true;
          parser.pause();
        }
      },
      onclosetag() {
        depth--;
      },
    },
    { lowerCaseAttributeNames: false, decodeEntities: true },
  );
  parser.end(source);
  return exceeded;
}

const BLOCK_TAG = /^(?:br|hr|p|div|li|h[1-6]|section|article|blockquote|pre|tr|td|th)$/;
const VOID_TAG =
  /^(?:area|base|basefont|br|col|command|embed|frame|hr|img|input|isindex|keygen|link|meta|param|source|track|wbr)$/;

// These elements can end implicitly when a sibling starts.
const OPTIONAL_END = new Map<string, RegExp>([
  [
    "p",
    /^(?:address|article|aside|blockquote|dd|details|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hgroup|hr|li|main|menu|nav|ol|p|pre|section|table|tbody|td|tfoot|th|tr|ul)$/,
  ],
  ["li", /^li$/],
  ["dt", /^(?:dt|dd)$/],
  ["dd", /^(?:dt|dd)$/],
  ["thead", /^(?:tbody|tfoot)$/],
  ["tbody", /^(?:tbody|tfoot)$/],
  ["tfoot", /^tbody$/],
  ["colgroup", /^(?:colgroup|thead|tbody|tfoot|tr)$/],
  ["tr", /^(?:tr|tbody|tfoot)$/],
  ["td", /^(?:td|th|tr|tbody|tfoot)$/],
  ["th", /^(?:td|th|tr|tbody|tfoot)$/],
  ["rt", /^(?:rt|rp)$/],
  ["rp", /^(?:rt|rp)$/],
  ["optgroup", /^optgroup$/],
  ["option", /^(?:option|optgroup)$/],
  ["head", /^body$/],
]);

export function extractTextWithoutDom(
  html: string,
  shouldSkip: (name: string, attributes: Record<string, string>) => boolean,
): string {
  // Parser shifts its entire stack for each open tag. Here each entry is pushed
  // and popped once, and unmatched end tags never cause a scan of the stack.
  const stack: { tag: string; hidden: boolean; previous: number | undefined }[] = [];
  const lastOpen = new Map<string, number>();
  const text: string[] = [];
  let tag = "";
  let attributes: Record<string, string> = {};
  let key = "";
  let value = "";

  function boundary(name: string) {
    if (BLOCK_TAG.test(name) && text.length && text.at(-1) !== "\n") text.push("\n");
  }

  function closeThrough(index: number) {
    while (stack.length > index) {
      const entry = stack.pop()!;
      if (entry.previous === undefined) lastOpen.delete(entry.tag);
      else lastOpen.set(entry.tag, entry.previous);
      if (!entry.hidden) boundary(entry.tag);
    }
  }

  function openTag() {
    while (stack.length && OPTIONAL_END.get(stack[stack.length - 1]!.tag)?.test(tag)) {
      closeThrough(stack.length - 1);
    }
    const hidden = stack.at(-1)?.hidden || tag === "title" || shouldSkip(tag, attributes);
    if (!hidden) boundary(tag);
    if (VOID_TAG.test(tag)) return;
    stack.push({ tag, hidden, previous: lastOpen.get(tag) });
    lastOpen.set(tag, stack.length - 1);
  }
  const tokenizer = new Tokenizer(
    { decodeEntities: true },
    {
      onopentagname(start, end) {
        tag = html.slice(start, end).toLowerCase();
        attributes = {};
      },
      onattribname(start, end) {
        key = html.slice(start, end).toLowerCase();
        value = "";
      },
      onattribdata(start, end) {
        value += html.slice(start, end);
      },
      onattribentity(codepoint) {
        value += String.fromCodePoint(codepoint);
      },
      onattribend() {
        if (!Object.hasOwn(attributes, key) && /^(?:hidden|aria-hidden|type|style)$/.test(key)) {
          attributes[key] = value;
        }
      },
      onopentagend: openTag,
      onselfclosingtag() {
        if (tag !== "svg" && tag !== "math") openTag();
      },
      onclosetag(start, end) {
        const index = lastOpen.get(html.slice(start, end).toLowerCase());
        if (index !== undefined) closeThrough(index);
      },
      ontext(start, end) {
        if (!stack.at(-1)?.hidden) text.push(html.slice(start, end));
      },
      ontextentity(codepoint) {
        if (!stack.at(-1)?.hidden) text.push(String.fromCodePoint(codepoint));
      },
      oncomment() {},
      oncdata() {},
      ondeclaration() {},
      onprocessinginstruction() {},
      onend() {},
    },
  );
  tokenizer.write(html);
  tokenizer.end();
  return text.join("");
}

export function parseHtmlDocument(html: string, url?: string): Document | null {
  // LinkeDOM treats fragments as the document element; Readability requires normal body ancestry.
  const prolog = inspectProlog(html);
  const source = /^<html(?:\s|>)/i.test(html.slice(prolog.contentOffset))
    ? html
    : `<!doctype html><html>${removeDoctype(html, prolog.doctypeRange)}</html>`;
  if (exceedsDomDepth(source)) return null;
  const pageUrl = url ? new URL(url) : null;
  const document = parseHTML(source, pageUrl ? { location: pageUrl } : undefined)
    .document as unknown as Document;
  normalizeHtmlAttributeNames(document);
  normalizeDocumentStructure(document);

  if (pageUrl) {
    const base = document.querySelector("base[href]");
    if (base) {
      try {
        base.setAttribute("href", new URL(base.getAttribute("href") ?? "", pageUrl).href);
      } catch {
        base.remove();
      }
    }
    Object.defineProperties(document, {
      documentURI: { configurable: true, value: pageUrl.href },
      URL: { configurable: true, value: pageUrl.href },
    });
  }

  // Readability uses uppercase tag names; browsers normalize them, while LinkeDOM preserves case.
  const createElement = document.createElement.bind(document);
  document.createElement = ((tagName: string, options?: ElementCreationOptions) =>
    createElement(tagName.toLowerCase(), options)) as typeof document.createElement;

  return document;
}

function normalizeHtmlAttributeNames(document: Document): void {
  const mathMlElements = new WeakSet<Element>();
  for (const element of document.querySelectorAll("*")) {
    if (
      element.tagName.toLowerCase() === "math" ||
      (element.parentElement && mathMlElements.has(element.parentElement))
    ) {
      mathMlElements.add(element);
    }
    if (element.namespaceURI !== "http://www.w3.org/1999/xhtml") continue;
    // LinkeDOM reports MathML as XHTML even though adjusted MathML attributes are case-sensitive.
    if (mathMlElements.has(element)) continue;
    const attributes = Array.from(element.attributes);
    const normalized = new Map<string, string>();
    for (const attribute of attributes) {
      const name = attribute.name.replace(/[A-Z]/g, (character) => character.toLowerCase());
      if (!normalized.has(name)) normalized.set(name, attribute.value);
    }
    if (
      normalized.size === attributes.length &&
      attributes.every((attribute) => normalized.has(attribute.name))
    ) {
      continue;
    }
    for (const attribute of attributes) element.removeAttribute(attribute.name);
    for (const [name, value] of normalized) element.setAttribute(name, value);
  }
}

function normalizeDocumentStructure(document: Document): void {
  const root = document.documentElement;
  if (!root || root.tagName.toLowerCase() !== "html") return;

  const children = Array.from(root.childNodes);
  const existingHead = children.find(
    (node): node is HTMLHeadElement =>
      node.nodeType === 1 && (node as Element).tagName.toLowerCase() === "head",
  );
  const existingBody = children.find(
    (node): node is HTMLBodyElement =>
      node.nodeType === 1 && (node as Element).tagName.toLowerCase() === "body",
  );
  const head = existingHead ?? (document.createElement("head") as HTMLHeadElement);
  const body = existingBody ?? (document.createElement("body") as HTMLBodyElement);
  const bodyIndex = existingBody ? children.indexOf(existingBody) : -1;
  const originalBodyStart = body.firstChild;
  let bodyStarted = false;

  for (const [index, child] of children.entries()) {
    const tagName = child.nodeType === 1 ? (child as Element).tagName.toLowerCase() : null;
    if (tagName === "head") {
      if (child !== head) {
        head.append(...Array.from(child.childNodes));
        child.remove();
      }
      continue;
    }
    if (tagName === "body") {
      if (child !== body) {
        body.append(...Array.from(child.childNodes));
        child.remove();
      }
      bodyStarted = true;
      continue;
    }
    if (!existingHead && !bodyStarted && tagName && HEAD_CONTENT_TAGS.has(tagName)) {
      head.append(child);
      continue;
    }
    if (isSubstantiveRootNode(child)) bodyStarted = true;
    if (existingBody && index < bodyIndex && isSubstantiveRootNode(child)) {
      body.insertBefore(child, originalBodyStart);
    } else {
      body.append(child);
    }
  }

  root.replaceChildren(head, body);
}

function isSubstantiveRootNode(node: Node): boolean {
  if (node.nodeType === 1) return true;
  return node.nodeType === 3 && Boolean((node.textContent ?? "").trim());
}

function inspectProlog(html: string): {
  contentOffset: number;
  doctypeRange: { start: number; end: number } | null;
} {
  let offset = 0;
  let doctypeRange: { start: number; end: number } | null = null;

  while (offset < html.length) {
    const whitespace = html.slice(offset).match(/^\s+/)?.[0];
    if (whitespace) {
      offset += whitespace.length;
      continue;
    }
    if (html.startsWith("<!--", offset)) {
      const end = html.indexOf("-->", offset + 4);
      if (end < 0) break;
      offset = end + 3;
      continue;
    }
    if (html.startsWith("<?", offset)) {
      const end = html.indexOf("?>", offset + 2);
      if (end < 0) break;
      offset = end + 2;
      continue;
    }
    const doctype = html.slice(offset).match(/^<!doctype(?:\s+[^>]*)?>/i)?.[0];
    if (doctype && !doctypeRange) {
      doctypeRange = { start: offset, end: offset + doctype.length };
      offset += doctype.length;
      continue;
    }
    break;
  }

  return { contentOffset: offset, doctypeRange };
}

function removeDoctype(html: string, range: { start: number; end: number } | null): string {
  if (!range) return html;
  return `${html.slice(0, range.start)}${html.slice(range.end)}`;
}

export function serializeHtmlDocument(document: Document): string {
  const root = document.documentElement?.outerHTML ?? document.body?.innerHTML ?? "";
  if (!document.doctype) return root;
  return `<!DOCTYPE ${document.doctype.name}>${root}`;
}
