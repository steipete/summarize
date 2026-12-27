import type { DiarizationPreference } from "../../transcription/whisper/types.js";
import type { TranscriptCache } from "../cache/types.js";
import { appendNote } from "../link-preview/content/utils.js";
import {
  TRANSCRIPT_SOURCES,
  type CacheMode,
  type TranscriptDiagnostics,
  type TranscriptResolution,
  type TranscriptSource,
} from "../link-preview/types.js";
import { extractApplePodcastIds } from "../url.js";

export const DEFAULT_TTL_MS = 1000 * 60 * 60 * 24 * 7;
export const NEGATIVE_TTL_MS = 1000 * 60 * 60 * 6;

export interface CacheReadArguments {
  url: string;
  cacheMode: CacheMode;
  transcriptCache: TranscriptCache | null;
  transcriptTimestamps?: boolean;
  transcriptDiarization?: DiarizationPreference | null;
  fileMtime?: number | null;
}

export interface TranscriptCacheLookup {
  cached: Awaited<ReturnType<TranscriptCache["get"]>>;
  resolution: TranscriptResolution | null;
  diagnostics: TranscriptDiagnostics;
}

export function needsAppleEpisodeRefresh(url: string, metadata?: Record<string, unknown> | null) {
  if (!metadata || metadata.episodeMatch) return false;
  if (metadata.kind === "apple_itunes_rss_transcript" || metadata.kind === "apple_feed_transcript")
    return true;
  return (
    (metadata.kind === "apple_itunes_episode" ||
      metadata.kind === "apple_feed_url" ||
      metadata.kind === "rss_podcast_transcript" ||
      metadata.kind === "rss_enclosure") &&
    Boolean(extractApplePodcastIds(url)?.episodeId)
  );
}

export const readTranscriptCache = async ({
  url,
  cacheMode,
  transcriptCache,
  transcriptTimestamps = false,
  transcriptDiarization = null,
  fileMtime,
}: CacheReadArguments): Promise<TranscriptCacheLookup> => {
  const cached = transcriptCache
    ? await transcriptCache.get({ url, fileMtime: fileMtime ?? null })
    : null;
  const diagnostics = buildBaseDiagnostics(cacheMode);

  // Drop pre-GUID results entirely, including the fallback used after a provider miss.
  if (!cached || needsAppleEpisodeRefresh(url, cached.metadata)) {
    return { cached: null, resolution: null, diagnostics };
  }

  const provider = mapCachedSource(cached.source);
  diagnostics.provider = provider;
  diagnostics.attemptedProviders = provider ? [provider] : [];
  diagnostics.textProvided = Boolean(cached.content && cached.content.length > 0);

  if (cacheMode === "bypass") {
    diagnostics.notes = appendNote(
      diagnostics.notes,
      "Cached transcript ignored due to bypass request",
    );
    return { cached, resolution: null, diagnostics };
  }

  if (cached.expired) {
    diagnostics.cacheStatus = "expired";
    diagnostics.notes = appendNote(
      diagnostics.notes,
      "Cached transcript expired; fetching fresh copy",
    );
    return { cached, resolution: null, diagnostics };
  }

  diagnostics.cacheStatus = "hit";
  diagnostics.notes = appendNote(diagnostics.notes, "Served transcript from cache");

  const cachedSegments = extractSegments(cached.metadata);
  const hasSpeakerLabels = cached.metadata?.speakerLabels === true;
  if (!transcriptDiarization && hasSpeakerLabels) {
    diagnostics.notes = appendNote(
      diagnostics.notes,
      "Cached transcript includes speaker labels; fetching fresh copy",
    );
    return { cached, resolution: null, diagnostics };
  }
  const timestampsFlag = cached.metadata?.timestamps;
  if (transcriptTimestamps && timestampsFlag !== false && !cachedSegments) {
    diagnostics.notes = appendNote(
      diagnostics.notes,
      "Cached transcript missing timestamps; fetching fresh copy",
    );
    return { cached, resolution: null, diagnostics };
  }
  if (transcriptTimestamps && timestampsFlag === false) {
    diagnostics.notes = appendNote(diagnostics.notes, "Transcript timestamps unavailable");
  }
  if (
    transcriptDiarization &&
    !isCachedDiarizationCompatible(cached.metadata, transcriptDiarization)
  ) {
    diagnostics.notes = appendNote(
      diagnostics.notes,
      "Cached transcript missing requested speaker labels; fetching fresh copy",
    );
    return { cached, resolution: null, diagnostics };
  }

  const resolution: TranscriptResolution = {
    text: cached.content,
    source: provider,
    metadata: cached.metadata ?? null,
    segments: transcriptTimestamps ? cachedSegments : null,
  };
  return { cached, resolution, diagnostics };
};

export function isCachedDiarizationCompatible(
  metadata: Record<string, unknown> | null | undefined,
  preference: DiarizationPreference | null,
): boolean {
  const hasSpeakerLabels = metadata?.speakerLabels === true;
  if (!preference) return !hasSpeakerLabels;
  const provider = metadata?.diarizationProvider;
  return hasSpeakerLabels && provider === "elevenlabs";
}

const buildBaseDiagnostics = (cacheMode: CacheMode): TranscriptDiagnostics => ({
  cacheMode,
  cacheStatus: cacheMode === "bypass" ? "bypassed" : "miss",
  provider: null,
  attemptedProviders: [],
  textProvided: false,
  notes: cacheMode === "bypass" ? "Cache bypass requested" : null,
});

export const mapCachedSource = (source: string | null): TranscriptSource | null => {
  if (source === null) return null;
  return TRANSCRIPT_SOURCES.find((candidate) => candidate === source) ?? "unknown";
};

export const writeTranscriptCache = async ({
  url,
  service,
  resourceKey,
  result,
  transcriptCache,
  fileMtime,
}: {
  url: string;
  service: string;
  resourceKey: string | null;
  result: {
    text: string | null;
    source: TranscriptSource | null;
    metadata?: Record<string, unknown> | undefined;
  };
  transcriptCache: TranscriptCache | null;
  fileMtime?: number | null;
}): Promise<void> => {
  if (!transcriptCache) {
    return;
  }

  if (result.source === null && result.text === null) {
    return;
  }

  const ttlMs = result.text ? DEFAULT_TTL_MS : NEGATIVE_TTL_MS;
  const resolvedSource = result.source ?? (result.text ? "unknown" : "unavailable");

  await transcriptCache.set({
    url,
    service,
    resourceKey,
    ttlMs,
    content: result.text,
    source: resolvedSource,
    metadata: result.metadata ?? null,
    fileMtime,
  });
};

function extractSegments(metadata: Record<string, unknown> | null | undefined) {
  const segments = metadata?.segments;
  if (!Array.isArray(segments)) return null;
  const normalized = segments.filter((segment) => segment && typeof segment === "object");
  return normalized.length > 0 ? (normalized as TranscriptResolution["segments"]) : null;
}
