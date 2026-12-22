import { SUMMARY_LENGTH_SPECS } from "@steipete/summarize-core/prompts";
import type { SlidePresentationLength, SlideTimelineEntry } from "@steipete/summarize-core/slides";
import type { SummaryLength } from "./runtime-contracts";

export function resolveSlidesLengthArg(
  length: string,
  fallback: "short" | "medium" = "short",
): SlidePresentationLength {
  const normalized = length.trim().toLowerCase();
  if (Object.hasOwn(SUMMARY_LENGTH_SPECS, normalized)) {
    return { kind: "preset", preset: normalized as SummaryLength };
  }
  const match = /^(\d+(?:\.\d+)?)(k|m)?$/.exec(normalized);
  const value = Number(match?.[1]);
  if (!match || !Number.isFinite(value) || value <= 0) return { kind: "preset", preset: fallback };
  const multiplier = match[2] === "m" ? 1_000_000 : match[2] === "k" ? 1_000 : 1;
  return { kind: "chars", maxCharacters: Math.round(value * multiplier) };
}

export function createTimeline(slides: SlideTimelineEntry[]): SlideTimelineEntry[] {
  return slides.map(({ index, timestamp }) => ({
    index,
    timestamp: Number.isFinite(timestamp) ? timestamp : Number.NaN,
  }));
}

export function formatSlideTimestamp(seconds: number | null | undefined): string | null {
  if (seconds == null || !Number.isFinite(seconds)) return null;
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = String(total % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${secs}` : `${minutes}:${secs}`;
}
