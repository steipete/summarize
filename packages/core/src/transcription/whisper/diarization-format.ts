import type { TranscriptionSegment } from "./types.js";

const NO_SPACE_BEFORE_PATTERN = /^[,.;:!?%)\]}]/;
const NO_SPACE_AFTER_PATTERN = /[(\[{]$/;

export function appendTranscriptToken(current: string, token: string): string {
  const next = token.replace(/\s+/g, " ");
  if (!next) return current;
  if (!current) return next.trimStart();
  if (
    /^\s/.test(next) ||
    /\s$/.test(current) ||
    NO_SPACE_BEFORE_PATTERN.test(next) ||
    NO_SPACE_AFTER_PATTERN.test(current)
  ) {
    return `${current}${next}`;
  }
  return `${current} ${next}`;
}

export function formatDiarizedTranscript(segments: TranscriptionSegment[]): string | null {
  const lines = segments
    .map((segment) => {
      const text = segment.text.replace(/\s+/g, " ").trim();
      if (!text) return null;
      const speaker = segment.speaker?.trim();
      return speaker ? `${speaker}: ${text}` : text;
    })
    .filter((line): line is string => Boolean(line));
  return lines.length > 0 ? lines.join("\n") : null;
}
