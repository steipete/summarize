export { resolveTargetCharacters } from "../shared/summary-length.js";

export function formatOptionalString(value: string | null | undefined): string {
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }
  return "none";
}

export function formatOptionalNumber(value: number | null | undefined): string {
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return "none";
}

export function formatUSD(value: number, locale = "en"): string {
  if (!Number.isFinite(value)) return "n/a";
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 4,
    maximumFractionDigits: 4,
    useGrouping: false,
  }).format(value);
}

export function estimateWhisperTranscriptionCostUsd({
  transcriptionProvider,
  transcriptSource,
  mediaDurationSeconds,
  openaiWhisperUsdPerMinute,
}: {
  transcriptionProvider: string | null;
  transcriptSource: string | null;
  mediaDurationSeconds: number | null;
  openaiWhisperUsdPerMinute: number;
}): number | null {
  if (
    transcriptSource !== "whisper" &&
    transcriptSource !== "yt-dlp" &&
    transcriptSource !== "youtube-media"
  )
    return null;
  if (!transcriptionProvider || transcriptionProvider.toLowerCase() !== "openai") return null;
  if (
    typeof mediaDurationSeconds !== "number" ||
    !Number.isFinite(mediaDurationSeconds) ||
    mediaDurationSeconds <= 0
  ) {
    return null;
  }
  const perSecond = openaiWhisperUsdPerMinute / 60;
  const cost = mediaDurationSeconds * perSecond;
  return Number.isFinite(cost) && cost > 0 ? cost : null;
}
