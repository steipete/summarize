import { parseHtmlDocument } from "../../html-document.js";
import { decodeHtmlEntities, normalizeCandidate } from "./cleaner.js";
import { readStructuredMetadata } from "./jsonld.js";
import { pickFirstText, safeHostname } from "./utils.js";

export interface ParsedMetadata {
  title: string | null;
  description: string | null;
  siteName: string | null;
}

export function extractMetadataFromHtml(html: string, url: string) {
  const document = parseHtmlDocument(html);
  if (!document) {
    return {
      title: null,
      description: null,
      siteName: safeHostname(url),
      jsonLd: null,
      mediaPage: false,
    };
  }

  const title = pickFirstText([
    pickMetaContent(document, [
      'meta[property="og:title"]',
      'meta[name="og:title"]',
      'meta[name="twitter:title"]',
    ]),
    decodeHtmlEntities(document.querySelector("title")?.textContent ?? ""),
  ]);

  const description = pickMetaContent(document, [
    'meta[property="og:description"]',
    'meta[name="description"]',
    'meta[name="twitter:description"]',
  ]);

  const siteName = pickFirstText([
    pickMetaContent(document, ['meta[property="og:site_name"]', 'meta[name="application-name"]']),
    safeHostname(url),
  ]);

  return { title, description, siteName, ...readStructuredMetadata(document) };
}

export function extractMetadataFromFirecrawl(
  metadata: Record<string, unknown> | null | undefined,
): ParsedMetadata {
  return {
    title: pickFirstText([metadataString(metadata, "title"), metadataString(metadata, "ogTitle")]),
    description: pickFirstText([
      metadataString(metadata, "description"),
      metadataString(metadata, "ogDescription"),
    ]),
    siteName: pickFirstText([
      metadataString(metadata, "siteName"),
      metadataString(metadata, "ogSiteName"),
    ]),
  };
}

export function pickMetaContent(
  document: Document,
  selectors: string[],
  normalize: (value: string) => string | null = (value) =>
    normalizeCandidate(decodeHtmlEntities(value)),
): string | null {
  for (const selector of selectors) {
    const meta = document.querySelector(selector);
    if (!meta) continue;
    const normalized = normalize(meta.getAttribute("content") ?? meta.getAttribute("value") ?? "");
    if (normalized) return normalized;
  }
  return null;
}

function metadataString(
  metadata: Record<string, unknown> | null | undefined,
  key: string,
): string | null {
  if (!metadata) {
    return null;
  }
  const value = metadata[key];
  return typeof value === "string" ? normalizeCandidate(value) : null;
}
