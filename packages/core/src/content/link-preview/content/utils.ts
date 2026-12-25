import { formatTranscriptSegments } from "../../transcript/timestamps.js";
import type { CacheMode, TranscriptDiagnostics } from "../types.js";
import {
  applyContentBudget,
  countWords,
  normalizeCandidate,
  normalizeForPrompt,
} from "./cleaner.js";
import { MIN_HTML_CONTENT_CHARACTERS } from "./constants.js";
import {
  DEFAULT_CACHE_MODE,
  DEFAULT_TIMEOUT_MS,
  type ExtractedLinkContent,
  type EmbeddedVideoMode,
  type FetchLinkContentOptions,
  type FinalizationArguments,
  type FirecrawlMode,
  type TranscriptResolution,
  type SourceMetrics,
} from "./types.js";

const WWW_PREFIX_PATTERN = /^www\./i;
const TRANSCRIPT_LINE_SPLIT_PATTERN = /\r?\n/;
export const EMBEDDED_VIDEO_ARTICLE_THRESHOLD = 2000;

function resolveMediaDurationSecondsFromTranscriptMetadata(
  metadata: Record<string, unknown> | null | undefined,
): number | null {
  if (!metadata) return null;
  const direct = metadata.durationSeconds;
  if (typeof direct === "number" && Number.isFinite(direct) && direct > 0) {
    return direct;
  }
  const media = metadata.media;
  if (typeof media === "object" && media !== null) {
    const nested = (media as { durationSeconds?: unknown }).durationSeconds;
    if (typeof nested === "number" && Number.isFinite(nested) && nested > 0) {
      return nested;
    }
  }
  return null;
}

function resolveTranscriptionProviderFromTranscriptMetadata(
  metadata: Record<string, unknown> | null | undefined,
): string | null {
  if (!metadata) return null;
  const provider = metadata.transcriptionProvider;
  return typeof provider === "string" && provider.trim().length > 0 ? provider.trim() : null;
}

export function resolveCacheMode(options?: FetchLinkContentOptions) {
  return options?.cacheMode ?? DEFAULT_CACHE_MODE;
}

export function resolveMaxCharacters(options?: FetchLinkContentOptions): number | null {
  const candidate = options?.maxCharacters;
  if (typeof candidate !== "number" || !Number.isFinite(candidate) || candidate <= 0) {
    return null;
  }
  return Math.floor(candidate);
}

export function resolveTimeoutMs(options?: FetchLinkContentOptions): number {
  const candidate = options?.timeoutMs;
  if (typeof candidate !== "number" || !Number.isFinite(candidate) || candidate <= 0) {
    return DEFAULT_TIMEOUT_MS;
  }
  return Math.floor(candidate);
}

export function resolveFirecrawlMode(options?: FetchLinkContentOptions): FirecrawlMode {
  const candidate = options?.firecrawl;
  if (candidate === "off" || candidate === "auto" || candidate === "always") {
    return candidate;
  }
  return "auto";
}

export function appendNote(existing: string | null | undefined, next: string): string {
  if (!next) {
    return existing ?? "";
  }
  if (!existing || existing.length === 0) {
    return next;
  }
  return `${existing}; ${next}`;
}

export function safeHostname(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).hostname.replace(WWW_PREFIX_PATTERN, "");
  } catch {
    return null;
  }
}

export function pickFirstText(candidates: Array<string | null | undefined>): string | null {
  for (const candidate of candidates) {
    const normalized = normalizeCandidate(candidate);
    if (normalized) {
      return normalized;
    }
  }
  return null;
}

export function selectBaseContent(
  sourceContent: string,
  transcriptText: string | null,
  transcriptSegments?: TranscriptResolution["segments"],
): string {
  const transcript = normalizeTranscriptContent(transcriptText, transcriptSegments);
  return transcript ? `Transcript:\n${transcript}` : sourceContent;
}

function normalizeTranscriptContent(
  transcriptText: string | null,
  transcriptSegments?: TranscriptResolution["segments"],
): string | null {
  const timedTranscript = transcriptSegments?.length
    ? formatTranscriptSegments(transcriptSegments)
    : null;
  const transcriptCandidate = timedTranscript ?? transcriptText;
  if (!transcriptCandidate) return null;
  const normalized = normalizeForPrompt(transcriptCandidate);
  return normalized.length > 0 ? normalized : null;
}

export function captionMode(
  mode: EmbeddedVideoMode,
  mediaPage: boolean,
  article: string,
  transcript: string,
): Exclude<EmbeddedVideoMode, "auto"> {
  if (mode !== "auto") return mode;
  if (article.length < MIN_HTML_CONTENT_CHARACTERS) return "prefer";
  if (mediaPage && article.length < EMBEDDED_VIDEO_ARTICLE_THRESHOLD) return "prefer";
  if (transcript.length < 1_000) return mediaPage ? "prefer" : "off";
  const prose = article.replace(/\s+/g, " ");
  const captions = transcript.replace(/\s+/g, " ");
  if (prose.includes(captions)) return "off";
  // Descriptive transcripts interleave speech with descriptions of visuals.
  // Sample cues across the recording so a shared introduction isn't enough.
  if (mediaPage && prose.length - captions.length < EMBEDDED_VIDEO_ARTICLE_THRESHOLD) {
    const cues = transcript.split("\n").filter((line) => line.length >= 20);
    if (cues.length >= 10) {
      let matches = 0;
      for (let i = 0; i < 10; i++) {
        const cue = cues[Math.floor((i * (cues.length - 1)) / 9)];
        if (cue && prose.includes(cue)) matches++;
      }
      if (matches >= 8) return "prefer";
    }
  }
  return "both";
}

export function selectEmbeddedVideoContent({
  articleContent,
  transcriptText,
  transcriptSegments,
  mode,
  videoUrl,
}: {
  articleContent: string;
  transcriptText: string | null;
  transcriptSegments?: TranscriptResolution["segments"];
  mode: EmbeddedVideoMode;
  videoUrl?: string;
}): {
  baseContent: string;
  contentSections: FinalizationArguments["contentSections"];
  composition: "article" | "transcript" | "both";
} {
  const normalizedArticle = normalizeForPrompt(articleContent);
  const normalizedTranscript = normalizeTranscriptContent(transcriptText, transcriptSegments);
  if (mode === "off" || !normalizedTranscript) {
    return { baseContent: normalizedArticle, contentSections: null, composition: "article" };
  }

  const shouldCombine =
    normalizedArticle.length > 0 &&
    (mode === "both" ||
      (mode === "auto" && normalizedArticle.length >= EMBEDDED_VIDEO_ARTICLE_THRESHOLD));
  if (!shouldCombine) {
    return {
      baseContent: `Transcript:\n${normalizedTranscript}`,
      contentSections: null,
      composition: "transcript",
    };
  }

  const contentSections = [
    { heading: "Article", content: normalizedArticle },
    {
      heading: videoUrl ? `Embedded video transcript (${videoUrl})` : "Embedded media transcript",
      content: normalizedTranscript,
    },
  ];
  return {
    baseContent: joinSections(contentSections),
    contentSections,
    composition: "both",
  };
}

export function summarizeTranscript(transcriptText: string | null) {
  if (!transcriptText) {
    return { transcriptCharacters: null, transcriptLines: null, transcriptWordCount: null };
  }
  return {
    transcriptCharacters: transcriptText.length,
    transcriptLines:
      transcriptText.split(TRANSCRIPT_LINE_SPLIT_PATTERN).filter((line) => line.trim()).length ||
      null,
    transcriptWordCount: countWords(transcriptText) || null,
  };
}

export function ensureTranscriptDiagnostics(
  resolution: TranscriptResolution,
  cacheMode: CacheMode,
): TranscriptDiagnostics {
  if (resolution.diagnostics) {
    return resolution.diagnostics;
  }
  const hasText = typeof resolution.text === "string" && resolution.text.length > 0;
  const cacheStatus = cacheMode === "bypass" ? "bypassed" : hasText ? "miss" : "unknown";
  return {
    cacheMode,
    cacheStatus,
    textProvided: hasText,
    provider: resolution.source,
    attemptedProviders: resolution.source ? [resolution.source] : [],
    notes: cacheMode === "bypass" ? "Cache bypass requested" : null,
  };
}

export function finalizeExtractedLinkContent({
  url,
  baseContent,
  contentSections,
  maxCharacters,
  title,
  description,
  siteName,
  transcriptResolution,
  video,
  isVideoOnly,
  diagnostics,
}: FinalizationArguments): ExtractedLinkContent {
  const normalizedSections = (contentSections ?? [])
    .map((section) => ({
      heading: normalizeForPrompt(section.heading),
      content: normalizeForPrompt(section.content),
    }))
    .filter((section) => section.heading.length > 0 && section.content.length > 0);
  const normalized =
    normalizedSections.length > 0
      ? joinSections(normalizedSections)
      : normalizeForPrompt(baseContent);
  const contentBudget =
    typeof maxCharacters === "number" && normalizedSections.length > 1
      ? applySectionContentBudget(normalizedSections, maxCharacters)
      : typeof maxCharacters === "number"
        ? applyContentBudget(normalized, maxCharacters)
        : {
            content: normalized,
            truncated: false,
            totalCharacters: normalized.length,
            wordCount: countWords(normalized),
          };
  const { content, truncated, totalCharacters, wordCount } = contentBudget;
  const { transcriptCharacters, transcriptLines, transcriptWordCount } = summarizeTranscript(
    transcriptResolution.text,
  );
  const transcriptionProvider = resolveTranscriptionProviderFromTranscriptMetadata(
    transcriptResolution.metadata,
  );
  const mediaDurationSeconds = resolveMediaDurationSecondsFromTranscriptMetadata(
    transcriptResolution.metadata,
  );
  const transcriptSegments = transcriptResolution.segments ?? null;
  const transcriptTimedText = transcriptSegments
    ? formatTranscriptSegments(transcriptSegments)
    : null;
  const sourceMetrics = readSourceMetrics(transcriptResolution.metadata?.sourceMetrics);
  return {
    url,
    title,
    description,
    siteName,
    content,
    truncated,
    totalCharacters,
    wordCount,
    transcriptCharacters,
    transcriptLines,
    transcriptWordCount,
    transcriptSource: transcriptResolution.source,
    transcriptionProvider,
    transcriptMetadata: transcriptResolution.metadata ?? null,
    transcriptSegments,
    transcriptTimedText,
    mediaDurationSeconds,
    sourceMetrics,
    video,
    isVideoOnly,
    diagnostics,
  };
}

export function readSourceMetrics(value: unknown): SourceMetrics | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    record.platform !== "youtube" ||
    typeof record.videoId !== "string" ||
    record.videoId.length === 0 ||
    (record.viewCount !== null &&
      (typeof record.viewCount !== "number" ||
        !Number.isSafeInteger(record.viewCount) ||
        record.viewCount < 0)) ||
    typeof record.observedAt !== "string" ||
    !Number.isFinite(Date.parse(record.observedAt))
  ) {
    return null;
  }
  return {
    platform: "youtube",
    videoId: record.videoId,
    viewCount: record.viewCount,
    observedAt: record.observedAt,
  };
}

function joinSections(sections: Array<{ heading: string; content: string }>): string {
  return sections.map((section) => `${section.heading}:\n${section.content}`).join("\n\n");
}

export function applySectionContentBudget(
  sections: Array<{ heading: string; content: string }>,
  maxCharacters: number,
) {
  const fullContent = joinSections(sections);
  if (fullContent.length <= maxCharacters || maxCharacters < 160) {
    return applyContentBudget(fullContent, maxCharacters);
  }

  const framingCharacters = sections.reduce(
    (sum, section, index) => sum + section.heading.length + 2 + (index > 0 ? 2 : 0),
    0,
  );
  const available = Math.max(0, maxCharacters - framingCharacters);
  const initialBudgets = sections.map((section, index) => {
    const share = index === 0 ? 0.35 : 0.65 / Math.max(1, sections.length - 1);
    return Math.min(section.content.length, Math.floor(available * share));
  });
  let unused = available - initialBudgets.reduce((sum, budget) => sum + Math.max(0, budget), 0);
  for (let index = 0; index < sections.length && unused > 0; index += 1) {
    const room = sections[index]!.content.length - initialBudgets[index]!;
    const extra = Math.min(room, unused);
    initialBudgets[index] = initialBudgets[index]! + extra;
    unused -= extra;
  }

  const content = sections
    .map((section, index) => {
      const budget = Math.max(1, initialBudgets[index] ?? 1);
      return `${section.heading}:\n${applyContentBudget(section.content, budget).content}`;
    })
    .join("\n\n");
  const bounded =
    content.length > maxCharacters ? applyContentBudget(content, maxCharacters) : null;
  const finalContent = bounded?.content ?? content;
  return {
    content: finalContent,
    truncated: true,
    totalCharacters: fullContent.length,
    wordCount: countWords(finalContent),
  };
}
