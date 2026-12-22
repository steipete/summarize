import { parseHtmlDocument } from "../../html-document.js";
import { normalizeCandidate } from "./cleaner.js";

export type JsonLdContent = {
  title: string | null;
  description: string | null;
  type: string | null;
};

export function extractJsonLdContent(html: string): JsonLdContent | null {
  const document = parseHtmlDocument(html);
  try {
    const scripts = document.querySelectorAll('script[type="application/ld+json"]');
    const candidates: JsonLdContent[] = [];

    for (const script of scripts) {
      const raw = script.textContent;
      if (!raw) continue;
      try {
        const data = JSON.parse(raw);
        collectCandidates(data, candidates);
      } catch {
        // ignore malformed jsonld
      }
    }

    let best: JsonLdContent | null = null;
    for (const candidate of candidates) {
      if (!best || (candidate.description?.length ?? 0) > (best.description?.length ?? 0)) {
        best = candidate;
      }
    }
    return best;
  } catch {
    return null;
  }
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
    if (title || description) {
      out.push({ title, description, type: normalizeCandidate(type) });
    }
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
