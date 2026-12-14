import type { LinkPreviewProgressEvent } from "@steipete/summarize-core/content";
import { type CliLocale, createCliTranslator } from "../../locale.js";
import {
  formatBytes,
  formatBytesPerSecond,
  formatDurationSecondsSmart,
  formatElapsedMs,
} from "../format.js";
import type { ThemeRenderer } from "../theme.js";

export type TranscriptProgressState = {
  phase: "idle" | "download" | "whisper";
  service: "youtube" | "podcast" | "generic";
  downloadedBytes: number;
  totalBytes: number | null;
  startedAtMs: number | null;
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
  if (event.kind === "transcript-media-download-start") {
    state.phase = "download";
    state.service = event.service;
    state.mediaKind = event.mediaKind ?? state.mediaKind;
    state.downloadedBytes = 0;
    state.totalBytes = event.totalBytes;
    state.startedAtMs = nowMs;
    return;
  }

  if (event.kind === "transcript-media-download-progress") {
    const enteringPhase = state.phase !== "download";
    state.phase = "download";
    state.service = event.service;
    state.mediaKind = event.mediaKind ?? state.mediaKind;
    state.downloadedBytes = event.downloadedBytes;
    state.totalBytes = event.totalBytes;
    if (enteringPhase || state.startedAtMs == null) state.startedAtMs = nowMs;
    return;
  }

  if (event.kind === "transcript-media-download-done") {
    const enteringPhase = state.phase !== "download";
    state.phase = "download";
    state.service = event.service;
    state.mediaKind = event.mediaKind ?? state.mediaKind;
    state.downloadedBytes = event.downloadedBytes;
    state.totalBytes = event.totalBytes;
    if (enteringPhase || state.startedAtMs == null) state.startedAtMs = nowMs;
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
  const downloaded = formatBytes(state.downloadedBytes, locale);
  const total =
    typeof state.totalBytes === "number" &&
    state.totalBytes > 0 &&
    state.downloadedBytes <= state.totalBytes
      ? `/${formatBytes(state.totalBytes, locale)}`
      : "";
  const elapsedMs = typeof state.startedAtMs === "number" ? nowMs - state.startedAtMs : 0;
  const elapsed = formatElapsedMs(elapsedMs, locale);
  const rate =
    elapsedMs > 0 && state.downloadedBytes > 0
      ? `, ${formatBytesPerSecond(state.downloadedBytes / (elapsedMs / 1000), locale)}`
      : "";
  const text = createCliTranslator(
    locale,
    theme ? { uiLabel: theme.label, uiDetail: theme.dim, uiValue: theme.value } : undefined,
  )("progress.mediaDownload", {
    kind: state.mediaKind,
    service: state.service,
    downloaded,
    total,
    elapsed,
    rate,
  });
  return text;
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
  const percent =
    typeof state.whisperProcessedSeconds === "number" &&
    typeof state.whisperTotalSeconds === "number" &&
    state.whisperTotalSeconds > 0
      ? Math.min(
          100,
          Math.max(
            0,
            Math.round((state.whisperProcessedSeconds / state.whisperTotalSeconds) * 100),
          ),
        )
      : null;
  const duration =
    typeof state.whisperProcessedSeconds === "number" &&
    typeof state.whisperTotalSeconds === "number" &&
    state.whisperTotalSeconds > 0
      ? `, ${formatDurationSecondsSmart(state.whisperProcessedSeconds, locale)}/${formatDurationSecondsSmart(
          state.whisperTotalSeconds,
          locale,
        )}`
      : typeof state.whisperTotalSeconds === "number" && state.whisperTotalSeconds > 0
        ? `, ${formatDurationSecondsSmart(state.whisperTotalSeconds, locale)}`
        : "";
  const parts =
    typeof state.whisperPartIndex === "number" &&
    typeof state.whisperParts === "number" &&
    state.whisperPartIndex > 0 &&
    state.whisperParts > 0
      ? `, ${state.whisperPartIndex}/${state.whisperParts}`
      : "";
  const text = createCliTranslator(
    locale,
    theme ? { uiLabel: theme.label, uiDetail: theme.dim, uiValue: theme.value } : undefined,
  )("progress.transcription", {
    service: state.service,
    provider: providerLabel,
    duration,
    parts,
    elapsed,
    percent: (percent ?? 0) / 100,
    hasPercent: percent !== null,
  });
  return text;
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

function formatProvider(hint: string): string {
  if (hint === "cpp") return "Whisper.cpp";
  if (hint === "onnx") return "ONNX (Parakeet/Canary)";
  if (hint === "groq") return "Whisper/Groq";
  if (hint === "assemblyai") return "AssemblyAI";
  if (hint === "gemini") return "Gemini";
  if (hint === "openai") return "Whisper/OpenAI";
  if (hint === "fal") return "Whisper/FAL";
  if (hint === "openrouter") return "OpenRouter";
  return "Whisper";
}

function firstChainPart(value: string): string;
function firstChainPart(value: string | null): string | null;
function firstChainPart(value: string | null): string | null {
  return value?.split("->", 1)[0]?.trim() || null;
}
