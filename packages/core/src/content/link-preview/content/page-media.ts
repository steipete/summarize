import { resolveTranscriptForLink } from "../../transcript/index.js";
import { shouldPreferUrlMode } from "../../url.js";
import type { LinkPreviewDeps } from "../deps.js";
import type { FirecrawlDiagnostics } from "../types.js";
import type { FetchLinkContentOptions, TranscriptResolution } from "./types.js";
import { captionMode, selectBaseContent, selectEmbeddedVideoContent } from "./utils.js";
import { detectPrimaryVideoDetailsFromHtml, resolveEmbeddedYoutubeDecision } from "./video.js";
import { refreshYoutubeSourceMetrics } from "./youtube-source-metrics.js";

export type PageExtractionContext = {
  url: string;
  deps: LinkPreviewDeps;
  timeoutMs: number;
  maxCharacters: number | null;
  cacheMode: FetchLinkContentOptions["cacheMode"];
  youtubeTranscriptMode: FetchLinkContentOptions["youtubeTranscript"];
  mediaTranscriptMode: FetchLinkContentOptions["mediaTranscript"];
  embeddedVideoMode?: FetchLinkContentOptions["embeddedVideo"];
  transcriptTimestamps?: FetchLinkContentOptions["transcriptTimestamps"];
  transcriptDiarization?: FetchLinkContentOptions["transcriptDiarization"];
  transcriptVideoDownload?: FetchLinkContentOptions["transcriptVideoDownload"];
  firecrawlDiagnostics: FirecrawlDiagnostics;
  markdownRequested: boolean;
};

export async function resolvePageMedia(
  context: PageExtractionContext,
  html: string | null,
  startedAtMs: number,
  refreshMetrics = html !== null,
) {
  const { url, deps, timeoutMs } = context;
  const detection = html ? detectPrimaryVideoDetailsFromHtml(html, url) : null;
  const video = detection?.video ?? null;
  const mode = context.embeddedVideoMode ?? "auto";
  const embeddedYoutube = resolveEmbeddedYoutubeDecision({
    pageUrl: url,
    detection,
    mode,
    youtubeTranscriptMode: context.youtubeTranscriptMode ?? "auto",
    mediaTranscriptMode: context.mediaTranscriptMode ?? "auto",
  });
  const transcriptResolution = await resolveTranscriptForLink(url, html, deps, {
    timeoutMs,
    youtubeTranscriptMode: embeddedYoutube.youtubeTranscriptMode,
    mediaTranscriptMode: embeddedYoutube.mediaTranscriptMode,
    transcriptTimestamps: context.transcriptTimestamps,
    transcriptDiarization: context.transcriptDiarization,
    transcriptVideoDownload: context.transcriptVideoDownload,
    cacheMode: context.cacheMode,
    embeddedMediaUrl: embeddedYoutube.shouldUse ? embeddedYoutube.detection?.video.url : null,
    ...(mode === "off" ? { skipEmbeddedMedia: true } : {}),
  });
  if (refreshMetrics && html !== null) {
    await refreshYoutubeSourceMetrics({
      url,
      html,
      detectedVideo: video,
      transcriptResolution,
      deps,
      timeoutMs,
      startedAtMs,
    });
  }
  return {
    video,
    mode,
    embeddedYoutube,
    transcriptResolution,
    preferMedia: context.mediaTranscriptMode === "prefer",
    isMediaUrl: shouldPreferUrlMode(url),
  };
}

function withoutCaptions({ diagnostics }: TranscriptResolution): TranscriptResolution {
  return {
    text: null,
    source: null,
    diagnostics: diagnostics && { ...diagnostics, provider: null, textProvided: false },
  };
}

export function composePageContent(
  articleContent: string,
  {
    mode,
    embeddedYoutube,
    transcriptResolution,
    preferMedia,
    isMediaUrl,
    video,
  }: Awaited<ReturnType<typeof resolvePageMedia>>,
  { mediaPage, articleText }: { mediaPage: boolean; articleText: string },
) {
  if (transcriptResolution.source === "embedded" && transcriptResolution.text) {
    const choice = captionMode(
      mode === "auto" && preferMedia ? "prefer" : mode,
      isMediaUrl || mediaPage,
      articleText,
      transcriptResolution.text,
    );
    const selection = selectEmbeddedVideoContent({
      articleContent,
      transcriptText: transcriptResolution.text,
      transcriptSegments: transcriptResolution.segments,
      mode: choice,
    });
    return {
      ...selection,
      transcriptResolution:
        choice === "off" ? withoutCaptions(transcriptResolution) : transcriptResolution,
      embeddedVideo: {
        mode,
        detected: true,
        used: choice !== "off",
        url: video?.url ?? null,
        source: "track" as const,
        confidence: null,
        composition: selection.composition,
        notes: null,
      },
    };
  }
  const selection =
    embeddedYoutube.shouldUse && embeddedYoutube.detection
      ? selectEmbeddedVideoContent({
          articleContent,
          transcriptText: transcriptResolution.text,
          transcriptSegments: transcriptResolution.segments,
          mode,
          videoUrl: embeddedYoutube.detection.video.url,
        })
      : null;
  return {
    transcriptResolution,
    baseContent:
      selection?.baseContent ??
      selectBaseContent(articleContent, transcriptResolution.text, transcriptResolution.segments),
    contentSections: selection?.contentSections ?? null,
    embeddedVideo: {
      mode,
      detected: embeddedYoutube.detection !== null,
      used: Boolean(embeddedYoutube.shouldUse && transcriptResolution.text),
      url: embeddedYoutube.detection?.video.url ?? null,
      source: embeddedYoutube.detection?.source ?? null,
      confidence: embeddedYoutube.detection?.confidence ?? null,
      composition: selection?.composition ?? "article",
      notes: embeddedYoutube.notes,
    },
  };
}
