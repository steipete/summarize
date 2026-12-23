import type { TranscriptSegment } from "../../../link-preview/types.js";
import { NetworkAddressError, type NetworkLookup } from "../../../network-guard.js";
import { parseJsonTranscript, parseVttTranscript } from "../../parse.js";
import { createTranscriptResourceFetch } from "../resource-fetch.js";
import { readTranscriptTextWithLimit } from "../response-size-limit.js";
import { TRANSCRIPTION_TIMEOUT_MS } from "./constants.js";
import {
  decodeXmlEntities,
  extractFeedItems,
  extractItemTitle,
  normalizeLooseTitle,
} from "./rss-feed.js";

type TranscriptCandidate = { url: string; type: string | null };

export async function tryFetchTranscriptFromFeedXml({
  fetchImpl,
  feedXml,
  episodeTitle,
  notes,
  lookup,
}: {
  fetchImpl: typeof fetch;
  feedXml: string;
  episodeTitle: string | null;
  notes: string[];
  lookup?: NetworkLookup;
}): Promise<{
  text: string;
  transcriptUrl: string;
  transcriptType: string | null;
  segments: TranscriptSegment[] | null;
} | null> {
  const fetchTranscript = createTranscriptResourceFetch(fetchImpl, lookup);
  const items = extractFeedItems(feedXml);
  const normalizedTarget = episodeTitle ? normalizeLooseTitle(episodeTitle) : null;
  if (episodeTitle !== null && !normalizedTarget) return null;

  const failures = new Set<string>();
  for (const item of items) {
    if (normalizedTarget) {
      const title = extractItemTitle(item);
      if (!title || normalizeLooseTitle(title) !== normalizedTarget) continue;
    }

    const preferred = selectPreferredTranscriptCandidate(
      extractPodcastTranscriptCandidatesFromItem(item),
    );
    if (!preferred) {
      if (normalizedTarget) return null;
      continue;
    }

    const transcriptUrl = decodeXmlEntities(preferred.url);
    try {
      const res = await fetchTranscript(transcriptUrl, {
        signal: AbortSignal.timeout(TRANSCRIPTION_TIMEOUT_MS),
        headers: { accept: "text/vtt,text/plain,application/json;q=0.9,*/*;q=0.8" },
      });
      if (!res.ok) throw new Error(`transcript fetch failed (${res.status})`);

      const effectiveType = preferred.type ?? mediaType(res.headers.get("content-type"));
      const body = await readTranscriptTextWithLimit(res);
      const parsed = parseTranscriptBody({
        body,
        transcriptUrl,
        effectiveType,
      });
      if (!parsed.text) {
        if (normalizedTarget) return null;
        continue;
      }

      notes.push("Used RSS <podcast:transcript> (skipped Whisper)");
      return {
        text: parsed.text,
        transcriptUrl,
        transcriptType: effectiveType,
        segments: parsed.segments,
      };
    } catch (error) {
      if (normalizedTarget) {
        failures.add(error instanceof Error ? error.message : String(error));
        break;
      }
      if (error instanceof NetworkAddressError && failures.size < 3) failures.add(error.message);
    }
  }

  for (const failure of failures) notes.push(`RSS <podcast:transcript> fetch failed: ${failure}`);
  return null;
}

function mediaType(raw: string | null): string | null {
  return raw?.toLowerCase().split(";")[0]?.trim() ?? null;
}

function extractPodcastTranscriptCandidatesFromItem(itemXml: string): TranscriptCandidate[] {
  const matches = itemXml.matchAll(
    /<podcast:transcript\b[^>]*\burl\s*=\s*(['"])([^'"]+)\1[^>]*>/gi,
  );
  const results: TranscriptCandidate[] = [];
  for (const match of matches) {
    const tag = match[0];
    const url = match[2]?.trim();
    if (!url) continue;
    const type = tag.match(/\btype\s*=\s*(['"])([^'"]+)\1/i)?.[2]?.trim() ?? null;
    results.push({ url, type: mediaType(type) });
  }
  return results;
}

function selectPreferredTranscriptCandidate(
  candidates: TranscriptCandidate[],
): TranscriptCandidate | null {
  const json = candidates.find(
    (candidate) =>
      candidate.type === "application/json" || candidate.url.toLowerCase().endsWith(".json"),
  );
  if (json) return json;

  const vtt = candidates.find(
    (candidate) => candidate.type === "text/vtt" || candidate.url.toLowerCase().endsWith(".vtt"),
  );
  if (vtt) return vtt;

  return candidates[0] ?? null;
}

function parseTranscriptBody(args: {
  body: string;
  transcriptUrl: string;
  effectiveType: string | null;
}): { text: string | null; segments: TranscriptSegment[] | null } {
  const { body, transcriptUrl, effectiveType } = args;
  if (effectiveType === "application/json" || transcriptUrl.toLowerCase().endsWith(".json")) {
    try {
      return parseJsonTranscript(JSON.parse(body));
    } catch {
      return { text: null, segments: null };
    }
  }
  if (effectiveType === "text/vtt" || transcriptUrl.toLowerCase().endsWith(".vtt")) {
    return parseVttTranscript(body);
  }
  const plain = body.trim();
  return {
    text: plain.length > 0 ? plain : null,
    segments: null,
  };
}
