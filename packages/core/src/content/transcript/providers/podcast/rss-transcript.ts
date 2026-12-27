import type { TranscriptSegment } from "../../../link-preview/types.js";
import { NetworkAddressError, type NetworkLookup } from "../../../network-guard.js";
import { parseJsonTranscript, parseVttTranscript } from "../../parse.js";
import { createTranscriptResourceFetch } from "../resource-fetch.js";
import { readTranscriptTextWithLimit } from "../response-size-limit.js";
import {
  selectAppleRssEpisode,
  type AppleEpisodeIdentity,
  type TranscriptCandidate,
} from "./apple-rss.js";
import { TRANSCRIPTION_TIMEOUT_MS } from "./constants.js";
import {
  decodeXmlEntities,
  extractFeedItems,
  extractItemTitle,
  normalizeLooseTitle,
} from "./rss-feed.js";

function* feedCandidates(
  feedXml: string,
  episodeTitle: string | null,
  appleEpisode?: AppleEpisodeIdentity,
): Generator<TranscriptCandidate & { episodeMatch?: "guid" | "title" }> {
  if (appleEpisode) {
    if (!episodeTitle) return;
    const selected = selectAppleRssEpisode(feedXml, episodeTitle, appleEpisode);
    if (!selected) return;
    const preferred = selectPreferredTranscriptCandidate(selected.tracks);
    if (preferred) yield { ...preferred, episodeMatch: selected.episodeMatch };
    return;
  }

  const target = episodeTitle ? normalizeLooseTitle(episodeTitle) : null;
  if (episodeTitle !== null && !target) return;
  for (const item of extractFeedItems(feedXml)) {
    if (target) {
      const title = extractItemTitle(item);
      if (!title || normalizeLooseTitle(title) !== target) continue;
    }
    const preferred = selectPreferredTranscriptCandidate(
      extractPodcastTranscriptCandidatesFromItem(item),
    );
    if (preferred) yield { ...preferred, url: decodeXmlEntities(preferred.url) };
    if (target) return;
  }
}

export async function tryFetchTranscriptFromFeedXml({
  fetchImpl,
  feedXml,
  episodeTitle,
  appleEpisode,
  notes,
  lookup,
}: {
  fetchImpl: typeof fetch;
  feedXml: string;
  episodeTitle: string | null;
  appleEpisode?: AppleEpisodeIdentity;
  notes: string[];
  lookup?: NetworkLookup;
}): Promise<{
  text: string;
  episodeMatch?: "guid" | "title";
  transcriptUrl: string;
  transcriptType: string | null;
  segments: TranscriptSegment[] | null;
} | null> {
  const fetchTranscript = createTranscriptResourceFetch(fetchImpl, lookup);
  const failures = new Set<string>();
  for (const preferred of feedCandidates(feedXml, episodeTitle, appleEpisode)) {
    const transcriptUrl = preferred.url;
    try {
      const res = await fetchTranscript(transcriptUrl, {
        signal: AbortSignal.timeout(TRANSCRIPTION_TIMEOUT_MS),
        headers: { accept: "text/vtt,text/plain,application/json;q=0.9,*/*;q=0.8" },
      });
      if (!res.ok) throw new Error(`transcript fetch failed (${res.status})`);

      const effectiveType = mediaType(preferred.type) ?? mediaType(res.headers.get("content-type"));
      const body = await readTranscriptTextWithLimit(res);
      const parsed = parseTranscriptBody({
        body,
        transcriptUrl,
        effectiveType,
      });
      if (!parsed.text) continue;

      notes.push("Used RSS <podcast:transcript> (skipped Whisper)");
      return {
        text: parsed.text,
        ...(preferred.episodeMatch ? { episodeMatch: preferred.episodeMatch } : {}),
        transcriptUrl,
        transcriptType: effectiveType,
        segments: parsed.segments,
      };
    } catch (error) {
      if (episodeTitle !== null) {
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
    results.push({ url, type });
  }
  return results;
}

function selectPreferredTranscriptCandidate(
  candidates: TranscriptCandidate[],
): TranscriptCandidate | null {
  const json = candidates.find(
    (candidate) =>
      mediaType(candidate.type) === "application/json" ||
      candidate.url.toLowerCase().endsWith(".json"),
  );
  if (json) return json;

  const vtt = candidates.find(
    (candidate) =>
      mediaType(candidate.type) === "text/vtt" || candidate.url.toLowerCase().endsWith(".vtt"),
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
