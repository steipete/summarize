import type { LinkPreviewProgressEvent } from "@steipete/summarize-core/content";
import { type CliLocale, createCliTranslator } from "../../locale.js";
import { formatDurationSecondsSmart, formatElapsedMs } from "../format.js";
import type { ThemeRenderer } from "../theme.js";
import { downloadFields, type DownloadState } from "./display.js";

export type TranscriptProgressState = DownloadState & {
  phase: "idle" | "download" | "whisper";
  service: "youtube" | "podcast" | "generic";
  whisperProviderHint: string;
  mediaKind: "video" | "audio" | "unknown";
  whisperModelId: string | null;
  whisperProcessedSeconds: number | null;
  whisperTotalSeconds: number | null;
  whisperPartIndex: number | null;
  whisperParts: number | null;
};

export function createTranscriptProgressState(): TranscriptProgressState {
  return {
    phase: "idle",
    service: "generic",
    downloadedBytes: 0,
    totalBytes: null,
    startedAtMs: null,
    whisperProviderHint: "unknown",
    mediaKind: "audio",
    whisperModelId: null,
    whisperProcessedSeconds: null,
    whisperTotalSeconds: null,
    whisperPartIndex: null,
    whisperParts: null,
  };
}

export function applyTranscriptProgressEvent(
  state: TranscriptProgressState,
  event: LinkPreviewProgressEvent,
  nowMs: number,
): void {
  if (
    event.kind === "transcript-media-download-start" ||
    event.kind === "transcript-media-download-progress" ||
    event.kind === "transcript-media-download-done"
  ) {
    const start = event.kind === "transcript-media-download-start";
    if (start || state.phase !== "download" || state.startedAtMs === null)
      state.startedAtMs = nowMs;
    state.phase = "download";
    state.service = event.service;
    state.mediaKind = event.mediaKind ?? state.mediaKind;
    state.downloadedBytes = start ? 0 : event.downloadedBytes;
    state.totalBytes = event.totalBytes;
    return;
  }
  if (event.kind === "transcript-whisper-start") {
    state.phase = "whisper";
    state.service = event.service;
    state.whisperProviderHint = event.providerHint;
    state.whisperModelId = event.modelId;
    state.whisperProcessedSeconds = null;
    state.whisperTotalSeconds = event.totalDurationSeconds;
    state.whisperPartIndex = 0;
    state.whisperParts = event.parts;
    state.startedAtMs = nowMs;
    return;
  }

  if (event.kind === "transcript-whisper-progress") {
    const enteringPhase = state.phase !== "whisper";
    state.phase = "whisper";
    state.service = event.service;
    state.whisperProcessedSeconds = event.processedDurationSeconds;
    state.whisperTotalSeconds = event.totalDurationSeconds;
    state.whisperPartIndex = event.partIndex;
    state.whisperParts = event.parts;
    if (enteringPhase || state.startedAtMs == null) state.startedAtMs = nowMs;
  }
}

export function renderTranscriptSimple(
  state: TranscriptProgressState,
  theme?: ThemeRenderer | null,
  locale: CliLocale = /* i18n-ignore: Default locale code for message/number formatting. */ "en",
): string | null {
  if (state.phase === "download") return renderSimple(downloadTitle(state, locale), theme);
  if (state.phase === "whisper")
    return renderSimple(createCliTranslator(locale)("transcribing"), theme);
  return null;
}

export function renderTranscriptLine(
  state: TranscriptProgressState,
  {
    nowMs,
    theme,
    locale = "en",
  }: {
    nowMs: number;
    theme?: ThemeRenderer | null;
    locale?: CliLocale;
  },
): string | null {
  if (state.phase === "download") return renderDownloadLine(state, nowMs, locale, theme);
  if (state.phase === "whisper") return renderWhisperLine(state, nowMs, locale, theme);
  return null;
}

export function resolveTranscriptOscPayload(
  state: TranscriptProgressState,
  locale: CliLocale = /* i18n-ignore: Default locale code for message/number formatting. */ "en",
): { label: string; percent: number | null } | null {
  if (state.phase === "download") {
    return { label: downloadTitle(state, locale), percent: resolveDownloadPercent(state) };
  }
  if (state.phase === "whisper") {
    return {
      label: createCliTranslator(locale)("transcribing"),
      percent: resolveWhisperPercent(state),
    };
  }
  return null;
}

function renderDownloadLine(
  state: TranscriptProgressState,
  nowMs: number,
  locale: CliLocale,
  theme?: ThemeRenderer | null,
): string {
  return createCliTranslator(
    locale,
    theme ? { uiLabel: theme.label, uiDetail: theme.dim, uiValue: theme.value } : undefined,
  )("progress.mediaDownload", {
    kind: state.mediaKind,
    service: state.service,
    ...downloadFields(state, nowMs, locale),
  });
}

function renderWhisperLine(
  state: TranscriptProgressState,
  nowMs: number,
  locale: CliLocale,
  theme?: ThemeRenderer | null,
): string {
  const provider = formatProvider(firstChainPart(state.whisperProviderHint));
  const modelId = firstChainPart(state.whisperModelId);
  const providerLabel = modelId ? `${provider}, ${modelId}` : provider;
  const elapsedMs = typeof state.startedAtMs === "number" ? nowMs - state.startedAtMs : 0;
  const elapsed = formatElapsedMs(elapsedMs, locale);
  const { whisperProcessedSeconds: processed, whisperTotalSeconds: total } = state;
  const hasTotal = typeof total === "number" && total > 0;
  const hasPercent = hasTotal && typeof processed === "number";
  const percent = hasPercent
    ? Math.min(100, Math.max(0, Math.round((processed / total) * 100)))
    : 0;
  const elapsedDuration = hasPercent ? `${formatDurationSecondsSmart(processed, locale)}/` : "";
  const duration = hasTotal
    ? `, ${elapsedDuration}${formatDurationSecondsSmart(total, locale)}`
    : "";
  const parts =
    typeof state.whisperPartIndex === "number" &&
    typeof state.whisperParts === "number" &&
    state.whisperPartIndex > 0 &&
    state.whisperParts > 0
      ? `, ${state.whisperPartIndex}/${state.whisperParts}`
      : "";
  return createCliTranslator(
    locale,
    theme ? { uiLabel: theme.label, uiDetail: theme.dim, uiValue: theme.value } : undefined,
  )("progress.transcription", {
    service: state.service,
    provider: providerLabel,
    duration,
    parts,
    elapsed,
    percent: percent / 100,
    hasPercent,
  });
}

function renderSimple(label: string, theme?: ThemeRenderer | null): string {
  return theme ? `${theme.label(label)}${theme.dim("…")}` : `${label}…`;
}

function downloadTitle(state: TranscriptProgressState, locale: CliLocale): string {
  return createCliTranslator(locale)("progress.mediaDownloadLabel", { kind: state.mediaKind });
}

function resolveDownloadPercent(state: TranscriptProgressState): number | null {
  if (typeof state.totalBytes !== "number" || state.totalBytes <= 0) return null;
  if (state.downloadedBytes <= 0) return 0;
  return (state.downloadedBytes / state.totalBytes) * 100;
}

function resolveWhisperPercent(state: TranscriptProgressState): number | null {
  if (typeof state.whisperTotalSeconds === "number" && state.whisperTotalSeconds > 0) {
    const processed =
      typeof state.whisperProcessedSeconds === "number" ? state.whisperProcessedSeconds : 0;
    return (processed / state.whisperTotalSeconds) * 100;
  }
  if (typeof state.whisperParts === "number" && state.whisperParts > 0) {
    const index = typeof state.whisperPartIndex === "number" ? state.whisperPartIndex : 0;
    return (index / state.whisperParts) * 100;
  }
  return null;
}

function formatProvider(hint: string | null): string {
  if (hint === "cpp") return "Whisper.cpp";
  if (hint === "onnx") return "ONNX (Parakeet/Canary)";
  if (hint === "groq") return "Whisper/Groq";
  if (hint === "assemblyai") return "AssemblyAI";
  if (hint === "gemini") return "Gemini";
  if (hint === "openai") return "Whisper/OpenAI";
  if (hint === "fal") return "Whisper/FAL";
  return "Whisper";
}

function firstChainPart(value: string | null): string | null {
  return value?.split("->", 1)[0]?.trim() || null;
}
