import type { SummaryLength } from "../shared/contracts.js";

export type SlidePresentationLength =
  | { kind: "preset"; preset: SummaryLength }
  | { kind: "chars"; maxCharacters: number };

export type TranscriptSegment = { startSeconds: number; text: string };
export type SlideTimelineEntry = { index: number; timestamp: number };
