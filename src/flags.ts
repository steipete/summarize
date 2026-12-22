import type { SummaryLength } from "@steipete/summarize-core";
import { CliError } from "./locale.js";

export type YoutubeMode = "auto" | "web" | "apify" | "yt-dlp" | "no-auto";
export type FirecrawlMode = "off" | "auto" | "always";
export type MarkdownMode = "off" | "auto" | "llm" | "readability";
export type ExtractFormat = "text" | "markdown";
export type PreprocessMode = "off" | "auto" | "always";
export type StreamMode = "auto" | "on" | "off";
export type MetricsMode = "off" | "on" | "detailed";
export type VideoMode = "auto" | "transcript" | "understand";
export type EmbeddedVideoMode = "auto" | "off" | "prefer" | "both";
export type DiarizationMode = "auto" | "elevenlabs";

export type LengthArg =
  | { kind: "preset"; preset: SummaryLength }
  | { kind: "chars"; maxCharacters: number };

const SUMMARY_LENGTHS: SummaryLength[] = ["short", "medium", "long", "xl", "xxl"];
const DURATION_PATTERN = /^(?<value>\d+(?:\.\d+)?)(?<unit>ms|s|m|h)?$/i;
const COUNT_PATTERN = /^(?<value>\d+(?:\.\d+)?)(?<unit>k|m)?$/i;
const MIN_LENGTH_CHARS = 10;
const MIN_MAX_OUTPUT_TOKENS = 16;
const MIN_RETRIES = 0;
const MAX_RETRIES = 5;

function unsupportedOption(label: string, raw: string): never {
  throw new CliError("error.unsupportedOption", { label, raw: String(raw) });
}

function parseChoice<T extends string>(
  label: string,
  raw: string,
  values: readonly T[],
  aliases?: Readonly<Record<string, T>>,
): T {
  const value = raw.trim().toLowerCase();
  if (aliases && Object.hasOwn(aliases, value)) return aliases[value];
  return values.find((choice) => choice === value) ?? unsupportedOption(label, raw);
}

export function parseYoutubeMode(raw: string): YoutubeMode {
  return parseChoice("--youtube", raw, ["auto", "web", "apify", "yt-dlp", "no-auto"], {
    autp: "auto",
  });
}

export function parseFirecrawlMode(raw: string): FirecrawlMode {
  return parseChoice("--firecrawl", raw, ["off", "auto", "always"]);
}

export function parseMarkdownMode(raw: string): MarkdownMode {
  return parseChoice("--markdown-mode", raw, ["off", "auto", "llm", "readability"]);
}

export function parseExtractFormat(raw: string): ExtractFormat {
  return parseChoice("--format", raw, ["text", "markdown"], {
    txt: "text",
    plain: "text",
    md: "markdown",
  });
}

export function parsePreprocessMode(raw: string): PreprocessMode {
  return parseChoice("--preprocess", raw, ["off", "auto", "always"], { on: "always" });
}

export function parseStreamMode(raw: string): StreamMode {
  return parseChoice("--stream", raw, ["auto", "on", "off"]);
}

export function parseMetricsMode(raw: string): MetricsMode {
  return parseChoice("--metrics", raw, ["off", "on", "detailed"]);
}

export function parseVideoMode(raw: string): VideoMode {
  return parseChoice("--video-mode", raw, ["auto", "transcript", "understand"]);
}

export function parseEmbeddedVideoMode(raw: string): EmbeddedVideoMode {
  return parseChoice("--embedded-video", raw, ["auto", "off", "prefer", "both"]);
}

export function parseDiarizationMode(raw: string): DiarizationMode {
  if (raw.trim().toLowerCase() === "openai") {
    throw new CliError("error.diarizationProvider");
  }
  return parseChoice("--diarize", raw, ["auto", "elevenlabs"]);
}

export function parseDurationMs(raw: string): number {
  const match = DURATION_PATTERN.exec(raw.trim());
  const numeric = Number(match?.groups?.value);
  if (!Number.isFinite(numeric) || numeric <= 0) unsupportedOption("--timeout", raw);
  const unit = match?.groups?.unit?.toLowerCase() ?? "s";
  const multiplier = unit === "ms" ? 1 : unit === "s" ? 1000 : unit === "m" ? 60_000 : 3_600_000;
  return Math.floor(numeric * multiplier);
}

export function parseLengthArg(raw: string): LengthArg {
  const normalized = raw.trim().toLowerCase();
  const shorthand = { s: "short", m: "medium", l: "long" } as const;
  if (normalized in shorthand) {
    return { kind: "preset", preset: shorthand[normalized as keyof typeof shorthand] };
  }

  const preset = SUMMARY_LENGTHS.find((value) => value === normalized);
  if (preset) return { kind: "preset", preset };
  return { kind: "chars", maxCharacters: parseCount(raw, "--length") };
}

function parseCount(
  raw: string,
  label: "--length" | "--max-extract-characters" | "--max-output-tokens",
): number {
  const match = COUNT_PATTERN.exec(raw.trim().toLowerCase());
  const numeric = Number(match?.groups?.value);
  if (!Number.isFinite(numeric)) unsupportedOption(label, raw);
  if (numeric === 0) {
    if (label === "--max-extract-characters") return 0;
    unsupportedOption(label, raw);
  }
  const unit = match?.groups?.unit;
  const count = Math.floor(numeric * (unit === "k" ? 1000 : unit === "m" ? 1_000_000 : 1));
  const tokens = label === "--max-output-tokens";
  const min = tokens ? MIN_MAX_OUTPUT_TOKENS : MIN_LENGTH_CHARS;
  if (count < min) {
    throw new CliError("error.optionMinimum", { label, raw, min, unit: tokens ? "none" : "chars" });
  }
  return count;
}

export function parseMaxExtractCharactersArg(raw: string | undefined): number | null {
  if (!raw?.trim()) return null;
  return parseCount(raw, "--max-extract-characters") || null;
}

export function parseMaxOutputTokensArg(raw: string | undefined): number | null {
  return raw == null ? null : parseCount(raw, "--max-output-tokens");
}

export function parseRetriesArg(raw: string): number {
  const normalized = raw.trim();
  const numeric = Number(normalized);
  if (!/^\d+$/.test(normalized) || !Number.isFinite(numeric)) unsupportedOption("--retries", raw);
  if (numeric < MIN_RETRIES || numeric > MAX_RETRIES) {
    throw new CliError("error.optionRange", {
      label: "--retries",
      raw,
      min: MIN_RETRIES,
      max: MAX_RETRIES,
    });
  }
  return numeric;
}
