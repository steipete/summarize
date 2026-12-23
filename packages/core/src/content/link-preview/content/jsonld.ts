import { normalizeCandidate } from "./cleaner.js";
import { isPodcastLikeJsonLdType } from "./podcast-utils.js";

export type JsonLdContent = {
  title: string | null;
  description: string | null;
  type: string | null;
};

export function readStructuredMetadata(document: Document) {
  const candidates: JsonLdContent[] = [];
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    const raw = script.textContent;
    if (!raw) continue;
    try {
      collectCandidates(JSON.parse(raw), candidates);
    } catch {
      // Ignore malformed JSON-LD.
    }
  }

  let jsonLd: JsonLdContent | null = null;
  for (const candidate of candidates) {
    if (!candidate.title && !candidate.description) continue;
    if (!jsonLd || (candidate.description?.length ?? 0) > (jsonLd.description?.length ?? 0)) {
      jsonLd = candidate;
    }
  }

  const ogType = document
    .querySelector('meta[property="og:type"], meta[name="og:type"]')
    ?.getAttribute("content")
    ?.trim()
    .toLowerCase();
  // An Article graph can describe a clip as a separate VideoObject.
  const article =
    ogType === "article" ||
    candidates.some(({ type }) => type?.endsWith("article") || type === "blogposting");
  const mediaPage =
    !article &&
    (/^(?:video|audio|music|podcast)(?:\.|$)/.test(ogType ?? "") ||
      candidates.some(({ type }) => type !== "audioobject" && isPodcastLikeJsonLdType(type)) ||
      (candidates.some(({ type }) => type === "videoobject" || type === "audioobject") &&
        Boolean(document.querySelector('meta[property="og:video"], meta[property="og:audio"]'))) ||
      Boolean(document.querySelector("video, audio") && document.querySelector("#transcript")));
  return { jsonLd, mediaPage };
}

function collectCandidates(input: unknown, out: JsonLdContent[]) {
  if (!input) return;

  if (Array.isArray(input)) {
    for (const item of input) collectCandidates(item, out);
    return;
  }

  if (typeof input !== "object") return;

  const record = input as Record<string, unknown>;
  if (Array.isArray(record["@graph"])) {
    collectCandidates(record["@graph"], out);
  }

  const type = extractType(record);
  if (type) {
    const title = firstString(record, ["name", "headline", "title"]);
    const description = firstString(record, ["description", "summary"]);
    out.push({ title, description, type: normalizeCandidate(type) });
  }
}

function extractType(record: Record<string, unknown>): string | null {
  const raw = record["@type"];
  if (typeof raw === "string") return raw.toLowerCase();
  if (Array.isArray(raw)) {
    const found = raw.find((entry) => typeof entry === "string");
    return typeof found === "string" ? found.toLowerCase() : null;
  }
  return null;
}

function firstString(record: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return normalizeCandidate(value);
  }
  return null;
}
