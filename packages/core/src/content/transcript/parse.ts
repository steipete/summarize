import type { TranscriptSegment } from "../link-preview/types.js";
import { parseTimestampStringToMs, parseTimestampToMs } from "./timestamps.js";
import { isRecord } from "./utils.js";

type TranscriptParseResult = {
  text: string | null;
  segments: TranscriptSegment[] | null;
};

export function vttToSegments(raw: string): TranscriptSegment[] | null {
  const normalized = raw.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const segments: TranscriptSegment[] = [];

  let idx = 0;
  while (idx < lines.length) {
    const line = lines[idx]?.trim() ?? "";
    if (!line || line.toUpperCase() === "WEBVTT" || /^(NOTE|STYLE|REGION)\b/i.test(line)) {
      idx += 1;
      continue;
    }
    if (!line.includes("-->")) {
      idx += 1;
      continue;
    }

    const [startRaw, rest] = line.split("-->");
    const endRaw = rest?.trim().split(/\s+/)[0] ?? "";
    const startMs = parseTimestampStringToMs(startRaw?.trim() ?? "");
    const endMs = parseTimestampStringToMs(endRaw);
    idx += 1;

    const textLines: string[] = [];
    while (idx < lines.length) {
      const cueLine = lines[idx];
      if (!cueLine || cueLine.trim().length === 0) break;
      if (!/^(NOTE|STYLE|REGION)\b/i.test(cueLine.trim())) {
        textLines.push(cueLine.trim());
      }
      idx += 1;
    }
    idx += 1;

    if (startMs == null) continue;
    const text = textLines.join(" ").replace(/\s+/g, " ").trim();
    if (!text) continue;
    segments.push({
      startMs,
      endMs: endMs ?? null,
      text,
    });
  }

  return segments.length > 0 ? segments : null;
}

export function vttToPlainText(raw: string): string {
  const segments = vttToSegments(raw);
  if (segments) {
    return segments
      .map((segment) => segment.text)
      .join("\n")
      .trim();
  }

  const lines = raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .filter((line) => line.toUpperCase() !== "WEBVTT")
    .filter((line) => !/^\d{2}:\d{2}:\d{2}\.\d{3}\s+-->\s+\d{2}:\d{2}:\d{2}\.\d{3}/.test(line))
    .filter((line) => !/^\d+$/.test(line))
    .filter((line) => !/^(NOTE|STYLE|REGION)\b/i.test(line));
  return lines.join("\n").trim();
}

function nonEmptyText(value: unknown): string | null {
  return typeof value === "string" ? value.trim() || null : null;
}

export function parseJsonTranscript(payload: unknown): TranscriptParseResult {
  const record = isRecord(payload) ? payload : null;
  const text = nonEmptyText(record?.transcript) ?? nonEmptyText(record?.text);
  const items = Array.isArray(payload) ? payload : record?.segments;
  if (!Array.isArray(items)) return { text, segments: null };

  const segments: TranscriptSegment[] = [];
  const untimed: string[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    const startMs =
      parseTimestampToMs(item.startMs) ??
      parseTimestampToMs(item.start, true) ??
      parseTimestampToMs(item.startTime, true);
    if (startMs == null) {
      const line = nonEmptyText(item.text) ?? nonEmptyText(item.body);
      if (line) untimed.push(line);
      continue;
    }

    const line = nonEmptyText(item.text) ?? nonEmptyText(item.utf8) ?? nonEmptyText(item.body);
    if (!line) continue;
    const endMs =
      parseTimestampToMs(item.endMs) ??
      parseTimestampToMs(item.end, true) ??
      parseTimestampToMs(item.endTime, true);
    const speaker = nonEmptyText(item.speaker);
    segments.push({
      startMs,
      endMs,
      text: line.replace(/\s+/g, " "),
      ...(speaker ? { speaker } : {}),
    });
  }

  // Keep text aligned with the timed cues when the feed supplies both kinds of rows.
  const lines = segments.length ? segments.map((segment) => segment.text) : untimed;
  return { text: text ?? (lines.join("\n") || null), segments: segments.length ? segments : null };
}
