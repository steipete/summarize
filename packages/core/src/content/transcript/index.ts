import { assertDiarizationPreference } from "../../transcription/whisper/types.js";
import { appendNote } from "../link-preview/content/utils.js";
import { detectPrimaryVideoDetailsFromHtml } from "../link-preview/content/video.js";
import type { LinkPreviewDeps } from "../link-preview/deps.js";
import type {
  CacheMode,
  TranscriptDiagnostics,
  TranscriptResolution,
} from "../link-preview/types.js";
import { parseBilibiliVideoUrl, shouldPreferUrlMode } from "../url.js";
import {
  isCachedDiarizationCompatible,
  mapCachedSource,
  readTranscriptCache,
  writeTranscriptCache,
} from "./cache.js";
import { fetchTranscript as fetchGeneric } from "./providers/generic.js";
import {
  canHandle as canHandlePodcast,
  fetchTranscript as fetchPodcast,
} from "./providers/podcast.js";
import {
  canHandle as canHandleYoutube,
  fetchTranscript as fetchYoutube,
} from "./providers/youtube.js";
import { resolveTranscriptionConfig } from "./transcription-config.js";
import type { ProviderContext, ProviderFetchOptions, TranscriptService } from "./types.js";
import { extractYouTubeVideoId, isLoomVideoUrl, isYouTubeUrl, isRecord } from "./utils.js";

interface ResolveTranscriptOptions {
  timeoutMs?: number;
  youtubeTranscriptMode?: ProviderFetchOptions["youtubeTranscriptMode"];
  mediaTranscriptMode?: ProviderFetchOptions["mediaTranscriptMode"];
  mediaKindHint?: ProviderFetchOptions["mediaKindHint"];
  transcriptTimestamps?: ProviderFetchOptions["transcriptTimestamps"];
  transcriptDiarization?: ProviderFetchOptions["transcriptDiarization"];
  transcriptVideoDownload?: ProviderFetchOptions["transcriptVideoDownload"];
  cacheMode?: CacheMode;
  fileMtime?: number | null;
  embeddedMediaUrl?: string | null;
  skipEmbeddedMedia?: boolean;
}

function selectProvider(context: ProviderContext): {
  id: TranscriptService;
  fetchTranscript: typeof fetchGeneric;
} {
  if (canHandleYoutube(context)) return { id: "youtube", fetchTranscript: fetchYoutube };
  if (canHandlePodcast(context)) return { id: "podcast", fetchTranscript: fetchPodcast };
  return { id: "generic", fetchTranscript: fetchGeneric };
}

function cachedVideoId(metrics: unknown): string | null {
  return isRecord(metrics) && typeof metrics.videoId === "string" ? metrics.videoId : null;
}

export const resolveTranscriptForLink = async (
  url: string,
  html: string | null,
  deps: LinkPreviewDeps,
  {
    timeoutMs,
    youtubeTranscriptMode,
    mediaTranscriptMode,
    mediaKindHint,
    transcriptTimestamps,
    transcriptDiarization,
    transcriptVideoDownload,
    cacheMode: providedCacheMode,
    fileMtime,
    embeddedMediaUrl,
    skipEmbeddedMedia,
  }: ResolveTranscriptOptions = {},
): Promise<TranscriptResolution> => {
  assertDiarizationPreference(transcriptDiarization);
  const normalizedUrl = url.trim();
  const bilibili = mediaTranscriptMode === "prefer" ? parseBilibiliVideoUrl(normalizedUrl) : null;
  const detectedEmbeddedMediaUrl =
    typeof embeddedMediaUrl === "undefined" && html
      ? detectPrimaryVideoDetailsFromHtml(html, normalizedUrl)?.video.url
      : embeddedMediaUrl;
  const embeddedYoutubeUrl =
    !isYouTubeUrl(normalizedUrl) &&
    !isLoomVideoUrl(normalizedUrl) &&
    !bilibili &&
    typeof detectedEmbeddedMediaUrl === "string" &&
    isYouTubeUrl(detectedEmbeddedMediaUrl)
      ? detectedEmbeddedMediaUrl.trim()
      : null;
  const effectiveUrl = embeddedYoutubeUrl ?? normalizedUrl;
  const resourceKey = isYouTubeUrl(effectiveUrl) ? extractYouTubeVideoId(effectiveUrl) : null;
  const baseContext: ProviderContext = { url: effectiveUrl, html, resourceKey };
  const provider = selectProvider(baseContext);
  if (
    skipEmbeddedMedia &&
    provider.id === "generic" &&
    !shouldPreferUrlMode(normalizedUrl) &&
    !isLoomVideoUrl(normalizedUrl) &&
    !bilibili
  ) {
    return { text: null, source: null };
  }
  const cacheMode: CacheMode = providedCacheMode ?? "default";

  const cacheOptions = {
    cacheMode,
    transcriptCache: deps.transcriptCache,
    transcriptTimestamps: Boolean(transcriptTimestamps),
    transcriptDiarization: transcriptDiarization ?? null,
  };
  const cacheOutcome = await readTranscriptCache({
    ...cacheOptions,
    url: normalizedUrl,
    fileMtime: fileMtime ?? null,
  });
  const diagnostics: TranscriptDiagnostics = {
    cacheMode,
    cacheStatus: cacheOutcome.diagnostics.cacheStatus,
    textProvided: cacheOutcome.diagnostics.textProvided,
    provider: cacheOutcome.diagnostics.provider,
    attemptedProviders: [],
    notes: cacheOutcome.diagnostics.notes ?? null,
  };

  const cachedResourceKey =
    typeof cacheOutcome.cached?.resourceKey === "string" &&
    cacheOutcome.cached.resourceKey.trim().length > 0
      ? cacheOutcome.cached.resourceKey.trim()
      : null;
  const cachedVideoIdentity =
    cachedResourceKey ?? cachedVideoId(cacheOutcome.cached?.metadata?.sourceMetrics);
  const embeddedVideoIdentityMismatch = Boolean(
    cacheOutcome.cached && embeddedYoutubeUrl && resourceKey && cachedVideoIdentity !== resourceKey,
  );

  const bilibiliIdentityMismatch = Boolean(
    bilibili &&
    cacheOutcome.cached &&
    (cacheOutcome.cached.metadata?.site !== "bilibili" ||
      cacheOutcome.cached.metadata?.videoUrl !== bilibili.url),
  );
  if (cacheOutcome.resolution && !embeddedVideoIdentityMismatch && !bilibiliIdentityMismatch) {
    return {
      ...cacheOutcome.resolution,
      diagnostics,
    };
  }
  if (bilibiliIdentityMismatch && cacheMode !== "bypass") {
    diagnostics.cacheStatus = "miss";
    diagnostics.notes = appendNote(
      diagnostics.notes,
      "Cached transcript ignored because the Bilibili recording identity could not be verified",
    );
  }
  if (embeddedVideoIdentityMismatch) {
    diagnostics.cacheStatus = "miss";
    diagnostics.notes = appendNote(
      diagnostics.notes,
      "Cached transcript ignored because the embedded YouTube video changed or could not be verified",
    );
  }
  if (embeddedYoutubeUrl) {
    const embeddedCacheOutcome = await readTranscriptCache({
      ...cacheOptions,
      url: embeddedYoutubeUrl,
    });
    const embeddedCachedIdentity =
      embeddedCacheOutcome.cached?.resourceKey ??
      cachedVideoId(embeddedCacheOutcome.cached?.metadata?.sourceMetrics);
    if (embeddedCacheOutcome.resolution && resourceKey && embeddedCachedIdentity === resourceKey) {
      return {
        ...embeddedCacheOutcome.resolution,
        diagnostics: {
          ...embeddedCacheOutcome.diagnostics,
          notes: appendNote(
            embeddedCacheOutcome.diagnostics.notes,
            "Reused transcript cached by canonical embedded YouTube URL",
          ),
        },
      };
    }
  }

  const shouldReportProgress = provider.id === "youtube" || provider.id === "podcast";
  if (shouldReportProgress) {
    deps.onProgress?.({
      kind: "transcript-start",
      stage: "resolve",
      url: normalizedUrl,
      service: provider.id,
      hint:
        provider.id === "youtube"
          ? "YouTube: resolving transcript"
          : "Podcast: resolving transcript",
    });
  }

  const transcription = resolveTranscriptionConfig(deps);

  const providerResult = await provider.fetchTranscript(baseContext, {
    fetch: deps.fetch,
    timeoutMs,
    env: deps.env,
    scrapeWithFirecrawl: deps.scrapeWithFirecrawl,
    apifyApiToken: deps.apifyApiToken,
    ytDlpPath: deps.ytDlpPath,
    transcription,
    falApiKey: transcription.falApiKey,
    groqApiKey: transcription.groqApiKey,
    assemblyaiApiKey: transcription.assemblyaiApiKey,
    deepgramApiKey: transcription.deepgramApiKey,
    elevenlabsApiKey: transcription.elevenlabsApiKey,
    geminiApiKey: transcription.geminiApiKey,
    openaiApiKey: transcription.openaiApiKey,
    mediaCache: deps.mediaCache ?? null,
    resolveTwitterCookies: deps.resolveTwitterCookies ?? null,
    onProgress: deps.onProgress ?? null,
    youtubeTranscriptMode: youtubeTranscriptMode ?? "auto",
    mediaTranscriptMode: mediaTranscriptMode ?? "auto",
    mediaKindHint: mediaKindHint ?? null,
    transcriptTimestamps: transcriptTimestamps ?? false,
    transcriptDiarization: transcriptDiarization ?? null,
    transcriptVideoDownload: transcriptVideoDownload ?? false,
  });

  const textProvided = Boolean(providerResult.text);
  if (shouldReportProgress) {
    deps.onProgress?.({
      kind: "transcript-done",
      url: normalizedUrl,
      ok: textProvided,
      service: provider.id,
      source: providerResult.source,
      hint: providerResult.source ? `${provider.id}/${providerResult.source}` : provider.id,
    });
  }

  diagnostics.provider = providerResult.source;
  diagnostics.attemptedProviders = providerResult.attemptedProviders;
  diagnostics.textProvided = textProvided;
  if (providerResult.notes) {
    diagnostics.notes = appendNote(diagnostics.notes, providerResult.notes);
  }

  if (providerResult.source !== null || providerResult.text !== null) {
    const segments = providerResult.segments;
    if (transcriptTimestamps || transcriptDiarization || segments?.length) {
      const metadata = { ...providerResult.metadata };
      if (segments?.length) {
        if (transcriptTimestamps) metadata.timestamps = true;
        metadata.segments = segments;
      } else if (transcriptTimestamps) {
        metadata.timestamps ??= false;
      }
      providerResult.metadata = metadata;
    }
    const write = {
      service: provider.id,
      resourceKey,
      result: providerResult,
      transcriptCache: deps.transcriptCache,
    };
    await writeTranscriptCache({ ...write, url: normalizedUrl, fileMtime });
    if (embeddedYoutubeUrl) await writeTranscriptCache({ ...write, url: embeddedYoutubeUrl });
  }

  if (
    !providerResult.text &&
    !embeddedVideoIdentityMismatch &&
    !bilibiliIdentityMismatch &&
    cacheOutcome.cached?.content &&
    cacheMode !== "bypass" &&
    isCachedDiarizationCompatible(cacheOutcome.cached.metadata, transcriptDiarization ?? null)
  ) {
    diagnostics.cacheStatus = "fallback";
    diagnostics.provider = mapCachedSource(cacheOutcome.cached.source);
    diagnostics.textProvided = true;
    diagnostics.notes = appendNote(
      diagnostics.notes,
      "Falling back to cached transcript content after provider miss",
    );

    return {
      text: cacheOutcome.cached.content,
      source: diagnostics.provider,
      metadata: cacheOutcome.cached.metadata ?? null,
      diagnostics,
      segments: transcriptTimestamps
        ? resolveSegmentsFromMetadata(cacheOutcome.cached.metadata)
        : null,
    };
  }

  return {
    text: providerResult.text,
    source: providerResult.source,
    metadata: providerResult.metadata ?? null,
    diagnostics,
    segments: transcriptTimestamps ? (providerResult.segments ?? null) : null,
  };
};

const resolveSegmentsFromMetadata = (metadata?: Record<string, unknown> | null) => {
  const segments = metadata?.segments;
  return Array.isArray(segments) && segments.length > 0
    ? (segments as TranscriptResolution["segments"])
    : null;
};
