import { fetchYoutubeSourceMetrics, NEGATIVE_TTL_MS } from "@steipete/summarize-core/content";
import * as urlUtils from "@steipete/summarize-core/content/url";
import { buildExtractCacheKey } from "../../../cache.js";
import {
  createLinkPreviewClient,
  type ExtractedLinkContent,
  type LinkPreviewProgressEvent,
} from "../../../content/index.js";
import { createFirecrawlScraper } from "../../../firecrawl.js";
import { resolveSlideSource } from "../../../slides/index.js";
import { SpeakerIdentificationError } from "../../../speaker-identification/index.js";
import { writeVerbose } from "../../logging.js";
import { identifyTranscriptSpeakers, tweetClientOptions } from "../transcript.js";
import { resolveUrlFlowYtDlpPath } from "./external-media.js";
import { fetchLinkContentWithBirdTip } from "./extract.js";
import { resolveUrlFetchOptions } from "./fetch-options.js";
import type { UrlFlowContext } from "./types.js";

type LinkPreviewClientOptions = NonNullable<Parameters<typeof createLinkPreviewClient>[0]>;
type ConvertHtmlToMarkdown = LinkPreviewClientOptions["convertHtmlToMarkdown"];
type LinkPreviewProgressHandler = ((event: LinkPreviewProgressEvent) => void) | null;
const SOURCE_METRICS_TTL_MS = 60 * 60 * 1_000;
const SOURCE_METRICS_RETRY_TTL_MS = 5 * 60 * 1_000;
const SOURCE_METRICS_REFRESH_TIMEOUT_MS = 5_000;
const YOUTUBE_TRANSCRIPT_SOURCES = new Set(["youtubei", "captionTracks", "youtube-media", "apify"]);

function resolveYoutubeVideoId(extracted: ExtractedLinkContent, targetUrl: string): string | null {
  return (
    extracted.sourceMetrics?.videoId ??
    (extracted.video?.kind === "youtube"
      ? urlUtils.extractYouTubeVideoId(extracted.video.url)
      : null) ??
    urlUtils.extractYouTubeVideoId(targetUrl)
  );
}

export type UrlExtractionSession = {
  cacheStore: UrlFlowContext["cache"]["store"] | null;
  fetchInitialExtract: (url: string) => Promise<ExtractedLinkContent>;
  fetchWithCache: (
    targetUrl: string,
    options?: { bypassExtractCache?: boolean },
  ) => Promise<ExtractedLinkContent>;
};

export function createUrlExtractionSession({
  ctx,
  targetUrl,
  markdown,
  onProgress,
}: {
  ctx: UrlFlowContext;
  targetUrl?: string;
  markdown: {
    convertHtmlToMarkdown: ConvertHtmlToMarkdown;
    effectiveMarkdownMode: "off" | "auto" | "llm" | "readability";
    markdownRequested: boolean;
  };
  onProgress: LinkPreviewProgressHandler;
}): UrlExtractionSession {
  const { io, flags, model, cache: cacheState } = ctx;
  const log = (message: string) =>
    writeVerbose(io.stderr, flags.verbose, message, flags.verboseColor, io.envForRun);
  const urlFetch = io.urlFetch ?? io.fetch;
  const cacheStore = cacheState.mode === "default" ? cacheState.store : null;
  const transcriptCache = cacheStore ? cacheStore.transcriptCache : null;
  const firecrawlApiKey = model.apiStatus.firecrawlApiKey;
  const scrapeWithFirecrawl =
    model.apiStatus.firecrawlConfigured && flags.firecrawlMode !== "off" && firecrawlApiKey
      ? createFirecrawlScraper({
          apiKey: firecrawlApiKey,
          fetchImpl: io.fetch,
        })
      : null;

  const client = createLinkPreviewClient({
    env: io.envForRun,
    apifyApiToken: model.apiStatus.apifyToken,
    ytDlpPath: resolveUrlFlowYtDlpPath({
      urlFetch: io.urlFetch,
      ytDlpPath: model.apiStatus.ytDlpPath,
      allowGuardedExternalDownloader: Boolean(
        targetUrl && flags.videoMode === "transcript" && urlUtils.isLoomVideoUrl(targetUrl),
      ),
    }),
    transcription: {
      env: io.envForRun,
      falApiKey: model.apiStatus.falApiKey,
      groqApiKey: model.apiStatus.groqApiKey,
      assemblyaiApiKey: model.apiStatus.assemblyaiApiKey,
      deepgramApiKey: model.apiStatus.deepgramApiKey,
      elevenlabsApiKey: model.apiStatus.elevenlabsApiKey,
      openaiApiKey: model.apiStatus.openaiApiKey,
      geminiApiKey: model.apiStatus.googleApiKey,
    },
    scrapeWithFirecrawl,
    convertHtmlToMarkdown: markdown.convertHtmlToMarkdown,
    ...tweetClientOptions(io.env),
    fetch: urlFetch,
    transcriptCache,
    mediaCache: ctx.mediaCache ?? null,
    onProgress,
  });

  function cacheSourceMetrics(
    store: NonNullable<typeof cacheStore>,
    key: string,
    metrics: ExtractedLinkContent["sourceMetrics"],
  ) {
    if (metrics) store.setJson("extract", `${key}:source-metrics`, metrics, cacheState.ttlMs);
    store.setJson(
      "extract",
      `${key}:source-metrics-fresh`,
      { attempted: true },
      metrics ? SOURCE_METRICS_TTL_MS : SOURCE_METRICS_RETRY_TTL_MS,
    );
  }

  const fetchWithCache = async (
    targetUrl: string,
    { bypassExtractCache = false }: { bypassExtractCache?: boolean } = {},
  ): Promise<ExtractedLinkContent> => {
    const { localFile, options } = resolveUrlFetchOptions({
      targetUrl,
      flags,
      markdown,
      cacheMode: cacheState.mode,
    });
    const speakers = flags.speakerIdentification;
    const cacheKey =
      !localFile && cacheStore
        ? buildExtractCacheKey({
            url: targetUrl,
            options: {
              youtubeTranscript: options.youtubeTranscript,
              mediaTranscript: options.mediaTranscript,
              embeddedVideo: options.embeddedVideo,
              firecrawl: options.firecrawl,
              format: options.format,
              markdownMode: options.markdownMode ?? null,
              transcriptTimestamps: options.transcriptTimestamps ?? false,
              transcriptDiarization: options.transcriptDiarization ? "elevenlabs" : null,
              speakerIdentification: speakers
                ? {
                    sourceKey: speakers.sourceKey,
                    profileName: speakers.profileName,
                    host: speakers.host,
                    knownSpeakers: speakers.knownSpeakers,
                    context: speakers.context,
                    model: speakers.model,
                    minimumConfidence: speakers.minimumConfidence,
                    anchors: speakers.anchors,
                    remembered: speakers.remembered,
                    remember: speakers.remember,
                  }
                : null,
              throwOnAssetLikeHtmlError: options.throwOnAssetLikeHtmlError ?? false,
              ...(typeof options.maxCharacters === "number"
                ? { maxCharacters: options.maxCharacters }
                : {}),
            },
          })
        : null;
    if (!bypassExtractCache && !speakers?.remember && cacheKey && cacheStore) {
      const cached = cacheStore.getJson<ExtractedLinkContent>("extract", cacheKey);
      const bilibili =
        options.mediaTranscript === "prefer" ? urlUtils.parseBilibiliVideoUrl(targetUrl) : null;
      const needsBilibiliTranscript = Boolean(
        bilibili &&
        cached &&
        (!cached.transcriptCharacters ||
          cached.transcriptMetadata?.site !== "bilibili" ||
          cached.transcriptMetadata?.videoUrl !== bilibili.url),
      );
      // Older extracts always replaced articles with the first available caption track.
      const needsCaptionSelection =
        cached?.transcriptSource === "embedded" &&
        cached.diagnostics?.embeddedVideo?.source !== "track";
      const needsAppleEpisodeMatch =
        cached?.transcriptMetadata?.kind === "apple_itunes_rss_transcript" &&
        !cached.transcriptMetadata.episodeMatch;
      if (cached && !needsBilibiliTranscript && !needsCaptionSelection && !needsAppleEpisodeMatch) {
        const cachedVideoId = resolveYoutubeVideoId(cached, targetUrl);
        const separatelyCachedMetrics = cacheStore.getJson<
          NonNullable<ExtractedLinkContent["sourceMetrics"]>
        >("extract", `${cacheKey}:source-metrics`);
        const metricsFreshness = cacheStore.getJson<{ attempted: true }>(
          "extract",
          `${cacheKey}:source-metrics-fresh`,
        );
        if (metricsFreshness?.attempted === true) {
          return {
            ...cached,
            sourceMetrics:
              separatelyCachedMetrics?.videoId === cachedVideoId
                ? separatelyCachedMetrics
                : cached.sourceMetrics,
          };
        }
        const isYoutubeTranscript =
          (cached.transcriptSource != null &&
            YOUTUBE_TRANSCRIPT_SOURCES.has(cached.transcriptSource)) ||
          (cached.transcriptSource === "yt-dlp" && cached.video?.kind === "youtube");
        const needsSourceMetricsMigration =
          Boolean(cachedVideoId) &&
          (Boolean(urlUtils.extractYouTubeVideoId(targetUrl)) || isYoutubeTranscript) &&
          cached.sourceMetrics?.platform !== "youtube";
        const observedMs = cached.sourceMetrics
          ? Date.parse(cached.sourceMetrics.observedAt)
          : Number.NaN;
        const needsSourceMetricsRefresh =
          cached.sourceMetrics?.platform === "youtube" &&
          (!Number.isFinite(observedMs) || Date.now() - observedMs >= SOURCE_METRICS_TTL_MS);
        if (!needsSourceMetricsMigration && !needsSourceMetricsRefresh) {
          log("cache hit extract");
          return cached;
        }
        log("cache refresh extract (missing source metrics)");
        if (cachedVideoId) {
          const refreshedMetrics = await fetchYoutubeSourceMetrics({
            fetchImpl: urlFetch,
            ytDlpPath: resolveUrlFlowYtDlpPath({
              urlFetch: io.urlFetch,
              ytDlpPath: model.apiStatus.ytDlpPath,
            }),
            videoId: cachedVideoId,
            timeoutMs: Math.min(flags.timeoutMs, SOURCE_METRICS_REFRESH_TIMEOUT_MS),
          });
          if (refreshedMetrics) {
            cacheSourceMetrics(cacheStore, cacheKey, refreshedMetrics);
            return { ...cached, sourceMetrics: refreshedMetrics };
          }
        }
        cacheSourceMetrics(cacheStore, cacheKey, null);
        return separatelyCachedMetrics?.videoId === cachedVideoId
          ? { ...cached, sourceMetrics: separatelyCachedMetrics }
          : cached;
      }
      log("cache miss extract");
    }
    try {
      const content = await fetchLinkContentWithBirdTip({
        client,
        url: targetUrl,
        options,
        env: io.env,
      });
      const { extracted, cacheable } = await identifyTranscriptSpeakers({
        extracted: content,
        sourceUrl: targetUrl,
        openaiApiKey: model.apiStatus.openaiApiKey,
        maxContentCharacters: options.maxCharacters ?? null,
        fetchImpl: io.fetch,
        io,
        flags,
        model,
        record: "attempts",
      });
      if (cacheable && cacheKey && cacheStore) {
        const baseExtractTtlMs =
          extracted.transcriptSource === "unavailable" ? NEGATIVE_TTL_MS : cacheState.ttlMs;
        cacheStore.setJson("extract", cacheKey, extracted, baseExtractTtlMs);
        if (extracted.sourceMetrics?.platform === "youtube") {
          cacheSourceMetrics(cacheStore, cacheKey, extracted.sourceMetrics);
        }
        log("cache write extract");
      }
      return extracted;
    } catch (err) {
      if (err instanceof SpeakerIdentificationError || flags.speakerIdentification) throw err;
      const errorMessage =
        err instanceof Error
          ? [err.message, err.cause instanceof Error ? err.cause.message : null]
              .filter(Boolean)
              .join(": ")
          : String(err);
      if (
        !urlUtils.shouldPreferUrlMode(targetUrl) ||
        urlUtils.isTwitterStatusUrl(targetUrl) ||
        urlUtils.isPodcastHost(targetUrl)
      )
        throw err;
      log(`extract fallback url-only (${errorMessage})`);
      return {
        content: "",
        title: null,
        description: null,
        url: targetUrl,
        siteName: null,
        wordCount: 0,
        totalCharacters: 0,
        truncated: false,
        mediaDurationSeconds: null,
        video: null,
        isVideoOnly: true,
        transcriptSource: null,
        transcriptCharacters: null,
        transcriptWordCount: null,
        transcriptLines: null,
        transcriptMetadata: null,
        transcriptSegments: null,
        transcriptTimedText: null,
        transcriptionProvider: null,
        diagnostics: {
          strategy: "html",
          firecrawl: {
            attempted: false,
            used: false,
            cacheMode: cacheState.mode,
            cacheStatus: "bypassed",
            notes: `skipped (url-only fallback: ${errorMessage})`,
          },
          markdown: {
            requested: false,
            used: false,
            provider: null,
            notes: `skipped (url fallback: ${errorMessage})`,
          },
          transcript: {
            cacheMode: cacheState.mode,
            cacheStatus: "unknown",
            textProvided: false,
            provider: null,
            attemptedProviders: [],
          },
        },
      };
    }
  };

  const fetchInitialExtract = async (url: string): Promise<ExtractedLinkContent> => {
    const extracted = await fetchWithCache(url);
    if (
      !flags.slides ||
      resolveSlideSource({ url, extracted }) ||
      !urlUtils.isTwitterStatusUrl(url)
    )
      return extracted;
    const refreshed = await fetchWithCache(url, { bypassExtractCache: true });
    if (!resolveSlideSource({ url, extracted: refreshed })) return extracted;
    log("extract refresh for slides");
    return refreshed;
  };

  return {
    cacheStore,
    fetchInitialExtract,
    fetchWithCache,
  };
}
