import { describe, expect, it } from "vitest";
import {
  parseHtmlDocument as tryParseHtmlDocument,
  serializeHtmlDocument,
} from "../packages/core/src/content/html-document.js";
import { createLinkPreviewClient } from "../packages/core/src/content/link-preview/client.js";
import { extractReadabilityFromHtml } from "../packages/core/src/content/link-preview/content/readability.js";

function parseHtmlDocument(source: string): Document {
  const document = tryParseHtmlDocument(source);
  if (!document) throw new Error("Expected a DOM for this fixture");
  return document;
}

describe("HTML document adapter", () => {
  it("applies the element depth limit to the parsed structure, including the fragment root", () => {
    const article = "<section>".repeat(255) + "Text" + "</section>".repeat(255);
    expect(parseHtmlDocument(article).body.textContent).toBe("Text");
    expect(tryParseHtmlDocument(`<main>${article}</main>`)).toBeNull();
  });

  it("accepts over 150,000 tokens and 8 MiB at normal depth", () => {
    const rows = `<p class="entry">${"Text ".repeat(45)}<!--note--></p>`.repeat(37_500);
    const document = parseHtmlDocument(`<article>${rows}<p>Last</p></article>`);
    expect(document.querySelectorAll("p")).toHaveLength(37_501);
    expect(document.body.textContent).toMatch(/Last$/);
  });

  it("keeps short sibling paragraphs in order as Readability moves them", async () => {
    const intro = `<article><p>${"A substantial opening paragraph. ".repeat(40)}</p></article>`;
    const siblings = Array.from({ length: 10_000 }, (_, i) => `<p>Line ${i}.</p>`).join("");
    const result = await extractReadabilityFromHtml(intro + siblings);
    expect(result?.text.match(/Line \d+\./g)).toHaveLength(10_000);
    expect(result?.text).toMatch(/Line 9999\.$/);
  });

  it.each([
    ["nested divs", "<div>".repeat(5_000), "</div>".repeat(5_000)],
    ["unclosed formatting", "<p><font>".repeat(3_000), ""],
    ["extreme depth", "<div>".repeat(100_000), "</div>".repeat(100_000)],
  ])("extracts visible text from %s without building a DOM", async (_, start, end) => {
    const html = `<body>${start}<p>Still &amp; here</p><div hidden><div>Hidden</div>also hidden</div>
      <script>noise</script><span aria-hidden="TRUE">Secret</span><input hidden><svg/>
      <div style="display&#58; none">Invisible</div><p>Last paragraph</p>${end}`;
    const client = createLinkPreviewClient({
      fetch: async () => new Response(html, { headers: { "content-type": "text/html" } }),
    });
    expect(tryParseHtmlDocument(html)).toBeNull();
    const result = await client.fetchLinkContent("https://example.com", { cacheMode: "bypass" });
    expect(result.content).toBe("Still & here\nLast paragraph");
    expect(result.transcriptSource).toBeNull();
  });

  it("ignores tag-like text inside raw text elements when counting nesting", () => {
    const html = `<script>${"<section>".repeat(300)}</script><p>Visible</p>`;
    expect(parseHtmlDocument(html).body.textContent).toBe("Visible");
  });

  it("resumes visible text at implied paragraph and list item ends", async () => {
    const html = `${"<div>".repeat(500)}<p hidden>Draft<p>Published text<ul><li hidden>Skip<ul><li>Nested</li></ul><li>Visible</ul>
    <table><tbody hidden><tr><td>Noise</table><p>After table`;
    const client = createLinkPreviewClient({
      fetch: async () => new Response(html, { headers: { "content-type": "text/html" } }),
    });
    const result = await client.fetchLinkContent("https://example.com");
    expect(result.content).toBe("Published text\nVisible\nAfter table");
  });

  it("does not scan malformed comments before the depth fallback", async () => {
    const html = "<section>".repeat(500) + "Visible paragraph" + "<!--".repeat(30_000);
    const client = createLinkPreviewClient({
      fetch: async () => new Response(html, { headers: { "content-type": "text/html" } }),
    });
    expect((await client.fetchLinkContent("https://example.com")).content).toBe(
      "Visible paragraph",
    );
  });

  it("ignores unmatched closes and unwinds omitted descendants in hidden paragraphs", async () => {
    const html =
      "<div>".repeat(500) +
      "<p hidden>Draft</br>Private<select><option>Hidden</select><div>Published article</div>";
    const client = createLinkPreviewClient({
      fetch: async () => new Response(html, { headers: { "content-type": "text/html" } }),
    });
    expect((await client.fetchLinkContent("https://example.com")).content).toBe(
      "Published article",
    );
  });

  it.each(["blockquote", "details", "figcaption"])(
    "closes a hidden paragraph at the end of its %s",
    async (tag) => {
      const html = `${"<div>".repeat(500)}<${tag}><p hidden><em>Draft</em><br>Still hidden</${tag}><span>Published text</span>`;
      const client = createLinkPreviewClient({
        fetch: async () => new Response(html, { headers: { "content-type": "text/html" } }),
      });
      expect((await client.fetchLinkContent("https://example.com")).content).toBe("Published text");
    },
  );

  it("preserves textarea character references when serialized content is parsed again", () => {
    const original = parseHtmlDocument("<textarea>&amp;copy;</textarea>");
    const reopened = parseHtmlDocument(serializeHtmlDocument(original));
    expect(reopened.querySelector("textarea")?.textContent).toBe(
      original.querySelector("textarea")?.textContent,
    );
  });

  it("wraps fragments and keeps the doctype outside the body", () => {
    const document = parseHtmlDocument('<!doctype html><p id="content">Hello</p>');
    expect(document.documentElement?.tagName.toLowerCase()).toBe("html");
    expect(document.head).not.toBeNull();
    expect(document.body?.querySelector("#content")?.textContent).toBe("Hello");
    const serialized = serializeHtmlDocument(document);
    expect(serialized.match(/<!doctype/gi)).toHaveLength(1);
    expect(document.body?.innerHTML).not.toContain("doctype");
  });

  it("moves malformed document children into the body for Readability", async () => {
    const html = `<html><div><article><h1>Malformed article</h1>
      <p>This paragraph contains enough useful prose for article extraction to recognize it.</p>
      <p>A second substantial paragraph ensures that the document is considered readable.</p>
    </article></div></html>`;

    const result = await extractReadabilityFromHtml(html, "https://example.com/article");
    expect(result?.text).toContain("Malformed article");
    expect(result?.text).toContain("second substantial paragraph");
  });

  it("does not mistake raw html text for the document element", () => {
    const document = parseHtmlDocument(
      '<textarea><html></textarea><article id="content">Still present</article>',
    );
    expect(document.body?.querySelector("#content")?.textContent).toBe("Still present");
    expect(document.body?.querySelector("textarea")?.textContent).toBe("<html>");
  });

  it("normalizes documents with optional html tags", () => {
    const document = parseHtmlDocument(
      "<!doctype html><head><title>Optional tags</title></head><body><p>Body</p></body>",
    );
    expect(document.head?.querySelector("title")?.textContent).toBe("Optional tags");
    expect(document.body?.textContent).toBe("Body");
    expect(document.body?.querySelector("head, body")).toBeNull();
  });

  it("places leading document metadata in a synthesized head", () => {
    const document = parseHtmlDocument(
      '<title>Fragment title</title><meta name="description" content="Details"><article>Body</article>',
    );
    expect(document.title).toBe("Fragment title");
    expect(document.head?.querySelector('meta[name="description"]')).not.toBeNull();
    expect(document.body?.textContent).toBe("Body");
  });

  it("normalizes HTML attribute names without changing foreign content", () => {
    const document = parseHtmlDocument(
      '<META PROPERTY="og:title" CONTENT="Uppercase title"><video SRC="first.mp4" src="second.mp4"></video><svg viewBox="0 0 1 1"></svg><math><csymbol definitionURL="urn:example"></csymbol></math>',
    );
    expect(document.head?.querySelector('meta[property="og:title"]')?.getAttribute("content")).toBe(
      "Uppercase title",
    );
    expect(document.body?.querySelector("video")?.getAttribute("src")).toBe("first.mp4");
    expect(document.body?.querySelector("svg")?.hasAttribute("viewBox")).toBe(true);
    expect(document.body?.querySelector("csymbol")?.hasAttribute("definitionURL")).toBe(true);
  });

  it("recognizes full documents after an XML declaration", () => {
    const document = parseHtmlDocument(
      '<?xml version="1.0"?><!doctype html><html><head><title>XHTML</title></head><body><p>Body</p></body></html>',
    );
    expect(document.title).toBe("XHTML");
    expect(document.body?.textContent).toBe("Body");
  });

  it("preserves body content order around malformed head and body tags", () => {
    const document = parseHtmlDocument(
      "<html><div>Before</div><head><title>Title</title></head><body><p>Main</p></body><div>After</div></html>",
    );
    expect(document.body?.textContent).toBe("BeforeMainAfter");
    expect(document.head?.querySelector("title")?.textContent).toBe("Title");
  });

  it("resolves relative links against the page URL for Readability", async () => {
    const html = `<article><h1>Linked article</h1>
      <p>This paragraph contains enough useful prose and a <a href="/next">relative link</a>.</p>
      <p>A second substantial paragraph keeps the article extraction path deterministic.</p>
    </article>`;

    const result = await extractReadabilityFromHtml(html, "https://example.com/articles/current");
    expect(result?.html).toContain('href="https://example.com/next"');
  });

  it("does not execute scripts while parsing", () => {
    const marker = "__summarizeLinkedomExecutionMarker";
    delete (globalThis as Record<string, unknown>)[marker];
    const document = parseHtmlDocument(`<script>globalThis.${marker} = true</script><p>Safe</p>`);
    try {
      expect((globalThis as Record<string, unknown>)[marker]).toBeUndefined();
      expect(document.body?.textContent).toContain("Safe");
    } finally {
      delete (globalThis as Record<string, unknown>)[marker];
    }
  });
});
