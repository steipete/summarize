import { formatTimestamp, parseTimestampSeconds } from "@steipete/summarize-core/slides";
import type { ExtractedLinkContent } from "../content/index.js";

const TIMED_TRANSCRIPT_LINE_RE = /^\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s+/;
// i18n-ignore: Canonical model-output heading, independent of interface language.
const KEY_MOMENTS_HEADING_RE = /^\s{0,3}(?:#{1,6}\s*)?Key moments\s*:?\s*$/i;
const MARKDOWN_HEADING_RE = /^\s{0,3}#{1,6}\s+\S/;
const KEY_MOMENT_LINE_RE =
  /^\s*(?:[-*+]\s+)?(?:\[(\d{1,2}:\d{2}(?::\d{2})?)\]|(\d{1,2}:\d{2}(?::\d{2})?))(?=\s|[-:–—])/;
const SMALL_OVERSHOOT_TOLERANCE_SECONDS = 5;
type TimestampSource = Pick<
  ExtractedLinkContent,
  "transcriptSegments" | "transcriptTimedText" | "mediaDurationSeconds"
>;

function readTranscriptMaxSeconds(
  extracted: Pick<ExtractedLinkContent, "transcriptSegments" | "transcriptTimedText">,
): number | null {
  let maxSeconds: number | null = null;

  for (const segment of extracted.transcriptSegments ?? []) {
    if (!segment) continue;
    const startSeconds = Math.floor(segment.startMs / 1000);
    if (Number.isFinite(startSeconds) && startSeconds >= 0) {
      maxSeconds = maxSeconds == null ? startSeconds : Math.max(maxSeconds, startSeconds);
    }
    if (typeof segment.endMs === "number" && Number.isFinite(segment.endMs)) {
      const endSeconds = Math.floor(segment.endMs / 1000);
      if (endSeconds >= 0) {
        maxSeconds = maxSeconds == null ? endSeconds : Math.max(maxSeconds, endSeconds);
      }
    }
  }

  for (const line of extracted.transcriptTimedText?.split("\n") ?? []) {
    const match = line.trim().match(TIMED_TRANSCRIPT_LINE_RE);
    if (!match) continue;
    const seconds = parseTimestampSeconds(match[1] ?? "");
    if (seconds == null) continue;
    maxSeconds = maxSeconds == null ? seconds : Math.max(maxSeconds, seconds);
  }

  return maxSeconds;
}

function trimEdgeBlankLines(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start]?.trim() === "") start += 1;
  while (end > start && lines[end - 1]?.trim() === "") end -= 1;
  return lines.slice(start, end);
}

function hasKeyMomentsSection(markdown: string): boolean {
  return markdown.split("\n").some((line) => KEY_MOMENTS_HEADING_RE.test(line.trim()));
}

function cleanTranscriptMomentText(value: string): string {
  const cleaned = value.replace(/\s+/g, " ").replace(/^\W+/, "").trim();
  if (cleaned.length <= 140) return cleaned;
  const truncated = cleaned
    .slice(0, 140)
    .replace(/\s+\S*$/, "")
    .trim();
  return truncated.length > 0 ? `${truncated}...` : "";
}

function readTimedTranscriptMoments({
  extracted,
  maxSeconds,
}: {
  extracted: Pick<ExtractedLinkContent, "transcriptTimedText">;
  maxSeconds: number;
}): { seconds: number; text: string }[] {
  const moments: { seconds: number; text: string }[] = [];
  for (const line of extracted.transcriptTimedText?.split("\n") ?? []) {
    const match = line.trim().match(TIMED_TRANSCRIPT_LINE_RE);
    if (!match) continue;
    const seconds = parseTimestampSeconds(match[1] ?? "");
    if (seconds == null || seconds > maxSeconds) continue;
    const text = cleanTranscriptMomentText(line.trim().slice(match[0].length));
    if (!text) continue;
    moments.push({ seconds, text });
  }
  return moments;
}

function pickFallbackKeyMoments(
  moments: { seconds: number; text: string }[],
): { seconds: number; text: string }[] {
  if (moments.length <= 3) return moments;
  const last = moments.length - 1;
  return [moments[0], moments[Math.round(last / 2)], moments[last]];
}

export function buildSummaryTimestampLimitInstruction(extracted: TimestampSource): string | null {
  const maxSeconds = resolveSummaryTimestampUpperBound(extracted);
  if (maxSeconds == null) return null;
  return `The last available timestamp is ${formatTimestamp(maxSeconds)}. Never use a later timestamp.`;
}

export function resolveSummaryTimestampUpperBound(extracted: TimestampSource): number | null {
  const duration = extracted.mediaDurationSeconds;
  return typeof duration === "number" && Number.isFinite(duration) && duration > 0
    ? Math.floor(duration)
    : readTranscriptMaxSeconds(extracted);
}

export function sanitizeSummaryKeyMoments({
  markdown,
  maxSeconds,
}: {
  markdown: string;
  maxSeconds: number | null;
}): string {
  if (!markdown || maxSeconds == null) return markdown;

  const lines = markdown.split("\n");
  const output: string[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (!KEY_MOMENTS_HEADING_RE.test(line.trim())) {
      output.push(line);
      continue;
    }

    let sectionEnd = index + 1;
    while (sectionEnd < lines.length) {
      const candidate = lines[sectionEnd] ?? "";
      if (MARKDOWN_HEADING_RE.test(candidate.trim())) break;
      sectionEnd += 1;
    }

    const keptLines: string[] = [];
    let hasTimestamp = false;
    for (const sectionLine of lines.slice(index + 1, sectionEnd)) {
      const match = sectionLine.match(KEY_MOMENT_LINE_RE);
      if (!match) {
        keptLines.push(sectionLine);
        continue;
      }
      const raw = match[1] ?? match[2];
      const seconds = parseTimestampSeconds(raw);
      if (seconds == null || seconds - maxSeconds > SMALL_OVERSHOOT_TOLERANCE_SECONDS) continue;
      hasTimestamp = true;
      keptLines.push(
        seconds > maxSeconds ? sectionLine.replace(raw, formatTimestamp(maxSeconds)) : sectionLine,
      );
    }
    if (hasTimestamp) output.push(line, ...trimEdgeBlankLines(keptLines));
    index = sectionEnd - 1;
  }

  return output
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function ensureSummaryKeyMoments({
  markdown,
  extracted,
  maxSeconds,
}: {
  markdown: string;
  extracted: Pick<ExtractedLinkContent, "transcriptTimedText">;
  maxSeconds: number | null;
}): string {
  if (!markdown || maxSeconds == null || hasKeyMomentsSection(markdown)) return markdown;
  const moments = pickFallbackKeyMoments(readTimedTranscriptMoments({ extracted, maxSeconds }));
  if (moments.length === 0) return markdown;
  const section = [
    "### Key moments",
    ...moments.map((moment) => `- [${formatTimestamp(moment.seconds)}] ${moment.text}`),
  ].join("\n");
  return `${markdown.trim()}\n\n${section}`;
}
