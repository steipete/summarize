import sanitizeHtml from "sanitize-html";
import { parseHtmlDocument } from "../../html-document.js";
import { decodeHtmlEntities, escapeHtml, normalizeForPrompt } from "./cleaner.js";
import { extractVisibleTextWithoutDom, nonTextTags, stripHiddenHtml } from "./visibility.js";

const MIN_SEGMENT_LENGTH = 30;

const articleTags = [
  "article",
  "section",
  "div",
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ol",
  "ul",
  "li",
  "blockquote",
  "pre",
  "code",
  "span",
  "strong",
  "em",
  "br",
];

export function sanitizeHtmlForMarkdownConversion(html: string): string {
  const visible = stripHiddenHtml(html);
  if (visible === null) return escapeHtml(extractVisibleTextWithoutDom(html));
  return sanitizeHtml(visible, {
    allowedTags: [...articleTags, "a"],
    allowedAttributes: { a: ["href"] },
    nonTextTags,
    textFilter: decodeHtmlEntities,
  });
}

export function extractArticleContent(
  html: string,
  options?: { preserveShortSegments?: boolean },
): string {
  const segments = collectSegmentsFromHtml(html, options);
  if (segments.length > 0) {
    return segments.join("\n");
  }
  return normalizeForPrompt(extractPlainText(html));
}

export function collectSegmentsFromHtml(
  html: string,
  options?: { preserveShortSegments?: boolean },
): string[] {
  const minimumSegmentLength = options?.preserveShortSegments ? 1 : MIN_SEGMENT_LENGTH;
  const visible = stripHiddenHtml(html);
  if (visible === null) return [];
  const sanitized = sanitizeHtml(visible, {
    allowedTags: articleTags,
    allowedAttributes: {},
    nonTextTags,
    textFilter: decodeHtmlEntities,
  });

  const document = parseHtmlDocument(sanitized);
  if (!document) return [];
  const segments: string[] = [];

  for (const element of document.querySelectorAll("h1,h2,h3,h4,h5,h6,li,p,blockquote,pre")) {
    const tag = element.tagName.toLowerCase();
    const text = normalizeForPrompt(element.textContent ?? "").replaceAll(/\n+/g, " ");
    if (!text) continue;

    if (tag.startsWith("h")) {
      if (text.length >= 10) segments.push(text);
      continue;
    }

    if (tag === "li") {
      if (text.length >= Math.min(20, minimumSegmentLength)) segments.push(`• ${text}`);
      continue;
    }

    if (text.length >= minimumSegmentLength) segments.push(text);
  }

  if (segments.length === 0) {
    const fallback = normalizeForPrompt(document.body?.textContent || sanitized);
    return fallback ? [fallback] : [];
  }

  return segments;
}

export function extractPlainText(html: string): string {
  const visible = stripHiddenHtml(html);
  if (visible === null) return extractVisibleTextWithoutDom(html);
  const stripped = sanitizeHtml(visible, {
    allowedTags: [],
    allowedAttributes: {},
    nonTextTags,
  });
  return decodeHtmlEntities(stripped);
}
