import { isYouTubeUrl } from "@steipete/summarize-core/content/url";
import { cliMessage } from "../locale.js";
import type { FinishPart } from "./finish-line-types.js";

export type ExtractedForLengths = {
  url: string;
  siteName: string | null;
  totalCharacters: number;
  wordCount: number;
  transcriptCharacters: number | null;
  transcriptLines: number | null;
  transcriptWordCount: number | null;
  transcriptSource: string | null;
  transcriptionProvider: string | null;
  mediaDurationSeconds: number | null;
  video: { kind: "youtube" | "direct"; url: string } | null;
  isVideoOnly: boolean;
  diagnostics: { transcript: { cacheStatus: string } };
};

export function buildLengthPartsForFinishLine(
  extracted: ExtractedForLengths,
  detailed: boolean,
): FinishPart[] | null {
  const isYouTube = extracted.siteName === "YouTube" || isYouTubeUrl(extracted.url);
  const chars = extracted.transcriptCharacters;
  if (!isYouTube && !chars) return null;
  const parts: FinishPart[] = [];
  const hasTranscript = typeof chars === "number" && chars > 0;
  const omitInput =
    hasTranscript && extracted.totalCharacters > 0 && chars / extracted.totalCharacters >= 0.95;
  if (detailed && !omitInput) {
    parts.push({
      kind: "length",
      ...cliMessage("finish.inputLength", {
        chars: extracted.totalCharacters,
        words: extracted.wordCount,
      }),
    });
  }

  if (typeof chars !== "number" || chars <= 0) return parts.length ? parts : null;

  const words = extracted.transcriptWordCount ?? Math.max(0, Math.round(chars / 6));
  const seconds = extracted.mediaDurationSeconds;
  const exact = typeof seconds === "number" && seconds > 0;
  const durationSeconds = exact ? seconds : Math.max(0.1, words / 160) * 60;
  const approximate = !exact;
  const media = isYouTube
    ? "YouTube"
    : extracted.isVideoOnly || extracted.video
      ? "video"
      : hasTranscript
        ? "podcast"
        : "generic";
  parts.unshift({ kind: "compactTranscript", durationSeconds, approximate, media, words });
  if (!detailed || !hasTranscript) return parts;

  parts.push({
    kind: "length",
    ...cliMessage("finish.transcriptLength", { durationSeconds, approximate, words, chars }),
  });

  if (extracted.transcriptSource) {
    const providerSuffix =
      extracted.transcriptSource === "whisper" &&
      extracted.transcriptionProvider &&
      extracted.transcriptionProvider.trim().length > 0
        ? `/${extracted.transcriptionProvider.trim()}`
        : "";
    const cacheStatus = extracted.diagnostics?.transcript?.cacheStatus;
    const cachePart =
      typeof cacheStatus === "string" && cacheStatus !== "unknown" ? cacheStatus : null;
    const txParts: string[] = [`tx=${extracted.transcriptSource}${providerSuffix}`];
    if (cachePart) txParts.push(`cache=${cachePart}`);
    parts.push(txParts.join(" "));
  }
  return parts;
}
