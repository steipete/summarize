import type { TranscriptSegment } from "../link-preview/types.js";
import { parseTimestampStringToMs, parseTimestampToMs } from "./timestamps.js";
import { isRecord } from "./utils.js";

type TranscriptParseResult = {
  text: string | null;
  segments: TranscriptSegment[] | null;
};

export function parseVttTranscript(raw: string): TranscriptParseResult {
  const normalized = raw.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const segments: TranscriptSegment[] = [];

  let idx = 0;
  while (idx < lines.length) {
    const line = lines[idx++].trim();
    if (!line.includes("-->") || /^(NOTE|STYLE|REGION)\b/i.test(line)) continue;
    const [startRaw, rest] = line.split("-->");
    const endRaw = rest?.trim().split(/\s+/)[0] ?? "";
    const startMs = parseTimestampStringToMs(startRaw?.trim() ?? "");
    const endMs = parseTimestampStringToMs(endRaw);
    const textLines: string[] = [];
    while (idx < lines.length) {
      const cue = lines[idx++].trim();
      if (!cue) break;
      if (!/^(NOTE|STYLE|REGION)\b/i.test(cue)) textLines.push(cue);
    }

    if (startMs == null) continue;
    const text = textLines.join(" ").replace(/\s+/g, " ").trim();
    if (!text) continue;
    segments.push({
      startMs,
      endMs,
      text,
    });
  }

  if (segments.length) {
    return { text: segments.map((segment) => segment.text).join("\n"), segments };
  }

  const fallback = lines
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .filter((line) => line.toUpperCase() !== "WEBVTT")
    .filter((line) => !/^\d{2}:\d{2}:\d{2}\.\d{3}\s+-->\s+\d{2}:\d{2}:\d{2}\.\d{3}/.test(line))
    .filter((line) => !/^\d+$/.test(line))
    .filter((line) => !/^(NOTE|STYLE|REGION)\b/i.test(line));
  return { text: fallback.join("\n") || null, segments: null };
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
