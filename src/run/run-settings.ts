import type { CliProvider } from "../config.js";
import type {
  DiarizationMode,
  EmbeddedVideoMode,
  FirecrawlMode,
  LengthArg,
  MarkdownMode,
  PreprocessMode,
  VideoMode,
  YoutubeMode,
} from "../flags.js";
import {
  parseDiarizationMode,
  parseDurationMs,
  parseEmbeddedVideoMode,
  parseFirecrawlMode,
  parseLengthArg,
  parseMarkdownMode,
  parseMaxOutputTokensArg,
  parsePreprocessMode,
  parseRetriesArg,
  parseVideoMode,
  parseYoutubeMode,
} from "../flags.js";
import type { OutputLanguage } from "../language.js";
import { resolveOutputLanguage } from "../language.js";
import { CliError } from "../locale.js";
import { formatPresetLengthGuidance } from "../prompts/index.js";
import {
  parseOptionalBoolean,
  parseOptionalCliProviderOrder,
  parseOptionalSetting,
  parseTranscriber,
  type Transcriber,
} from "./run-settings-parse.js";

export type RunOverrides = {
  firecrawlMode: FirecrawlMode | null;
  markdownMode: MarkdownMode | null;
  preprocessMode: PreprocessMode | null;
  youtubeMode: YoutubeMode | null;
  videoMode: VideoMode | null;
  embeddedVideoMode: EmbeddedVideoMode | null;
  transcriptTimestamps: boolean | null;
  transcriptDiarization: DiarizationMode | null;
  forceSummary: boolean | null;
  timeoutMs: number | null;
  retries: number | null;
  maxOutputTokensArg: number | null;
  transcriber: Transcriber | null;
  autoCliFallbackEnabled: boolean | null;
  autoCliOrder: CliProvider[] | null;
};

type RunOverridesInput = {
  firecrawl?: unknown;
  markdownMode?: unknown;
  preprocess?: unknown;
  youtube?: unknown;
  videoMode?: unknown;
  embeddedVideo?: unknown;
  timestamps?: unknown;
  diarize?: unknown;
  forceSummary?: unknown;
  timeout?: unknown;
  retries?: unknown;
  maxOutputTokens?: unknown;
  transcriber?: unknown;
  autoCliFallback?: unknown;
  autoCliOrder?: unknown;
  // Older extensions send magicCli aliases and obsolete remember fields.
  autoCliRememberLastSuccess?: unknown;
  magicCliAuto?: unknown;
  magicCliOrder?: unknown;
  magicCliRememberLastSuccess?: unknown;
};

export function createEmptyRunOverrides(): RunOverrides {
  return {
    firecrawlMode: null,
    markdownMode: null,
    preprocessMode: null,
    youtubeMode: null,
    videoMode: null,
    embeddedVideoMode: null,
    transcriptTimestamps: null,
    transcriptDiarization: null,
    forceSummary: null,
    timeoutMs: null,
    retries: null,
    maxOutputTokensArg: null,
    transcriber: null,
    autoCliFallbackEnabled: null,
    autoCliOrder: null,
  };
}

export function resolveSummaryLength(raw: unknown, fallback = "long"): LengthArg {
  const value = typeof raw === "string" ? raw.trim() : "";
  return parseLengthArg(value || fallback);
}

export function buildPromptLengthInstruction(lengthArg: LengthArg): string {
  return lengthArg.kind === "chars"
    ? `Output is ${lengthArg.maxCharacters.toLocaleString()} characters.`
    : formatPresetLengthGuidance(lengthArg.preset);
}

export function resolveOutputLanguageSetting({
  raw,
  fallback,
}: {
  raw: unknown;
  fallback: OutputLanguage;
}): OutputLanguage {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return fallback;
  return resolveOutputLanguage(value);
}

export function resolveCliRunSettings({
  length,
  firecrawl,
  markdownMode,
  markdown,
  format,
  preprocess,
  youtube,
  timeout,
  retries,
  maxOutputTokens,
}: {
  length: string;
  firecrawl: string;
  markdownMode?: string | undefined;
  markdown?: string | undefined;
  format: "text" | "markdown";
  preprocess: string;
  youtube: string;
  timeout: string;
  retries: string;
  maxOutputTokens?: string | undefined;
}) {
  const strictOverrides = resolveRunOverrides(
    {
      firecrawl,
      markdownMode: format === "markdown" ? (markdownMode ?? markdown ?? "readability") : "off",
      preprocess,
      youtube,
      timeout,
      retries,
      maxOutputTokens,
    },
    { strict: true },
  );
  const requireOverride = <T>(value: T | null, label: string): T => {
    if (value == null) {
      throw new CliError("error.missingOverride", { label });
    }
    return value;
  };

  return {
    lengthArg: parseLengthArg(length),
    firecrawlMode: requireOverride(strictOverrides.firecrawlMode, "--firecrawl"),
    markdownMode: requireOverride(strictOverrides.markdownMode, "--markdown-mode"),
    preprocessMode: requireOverride(strictOverrides.preprocessMode, "--preprocess"),
    youtubeMode: requireOverride(strictOverrides.youtubeMode, "--youtube"),
    timeoutMs: requireOverride(strictOverrides.timeoutMs, "--timeout"),
    retries: requireOverride(strictOverrides.retries, "--retries"),
    maxOutputTokensArg: strictOverrides.maxOutputTokensArg,
  };
}

export function resolveRunOverrides(
  {
    firecrawl,
    markdownMode,
    preprocess,
    youtube,
    videoMode,
    embeddedVideo,
    timestamps,
    diarize,
    forceSummary,
    timeout,
    retries,
    maxOutputTokens,
    transcriber,
    autoCliFallback,
    autoCliOrder,
    magicCliAuto,
    magicCliOrder,
  }: RunOverridesInput,
  options: { strict?: boolean } = {},
): RunOverrides {
  const strict = options.strict ?? false;
  // The daemon accepts numeric milliseconds. The CLI parses bare strings as seconds.
  let timeoutMs: number | null;
  if (typeof timeout === "number") {
    timeoutMs = Number.isFinite(timeout) && timeout > 0 ? Math.floor(timeout) : null;
    if (strict && timeoutMs === null)
      throw new CliError("error.timeout", { value: String(timeout) });
  } else {
    timeoutMs = parseOptionalSetting(timeout, parseDurationMs, strict);
  }

  if (typeof retries === "number" && !Number.isInteger(retries)) {
    if (strict) throw new CliError("error.retries", { value: String(retries) });
    retries = undefined;
  }
  const retriesResolved = parseOptionalSetting(
    typeof retries === "number" ? String(retries) : retries,
    parseRetriesArg,
    strict,
  );

  if (
    typeof maxOutputTokens === "number" &&
    (!Number.isFinite(maxOutputTokens) || maxOutputTokens <= 0)
  ) {
    if (strict) throw new CliError("error.maxOutputTokens", { value: String(maxOutputTokens) });
    maxOutputTokens = undefined;
  }
  const maxOutputTokensArg = parseOptionalSetting(
    typeof maxOutputTokens === "number" ? String(maxOutputTokens) : maxOutputTokens,
    parseMaxOutputTokensArg,
    strict,
  );
  const transcriberOverride = parseTranscriber(transcriber, strict);
  const forceSummaryResolved = parseOptionalBoolean(forceSummary, strict, "--force-summary");
  const autoCliFallbackEnabled = parseOptionalBoolean(
    typeof autoCliFallback !== "undefined" ? autoCliFallback : magicCliAuto,
    strict,
    "--auto-cli-fallback",
  );
  const autoCliOrderResolved = parseOptionalCliProviderOrder(
    typeof autoCliOrder !== "undefined" ? autoCliOrder : magicCliOrder,
    strict,
  );

  return {
    firecrawlMode: parseOptionalSetting(firecrawl, parseFirecrawlMode, strict),
    markdownMode: parseOptionalSetting(markdownMode, parseMarkdownMode, strict),
    preprocessMode: parseOptionalSetting(preprocess, parsePreprocessMode, strict),
    youtubeMode: parseOptionalSetting(youtube, parseYoutubeMode, strict),
    videoMode: parseOptionalSetting(videoMode, parseVideoMode, strict),
    embeddedVideoMode: parseOptionalSetting(embeddedVideo, parseEmbeddedVideoMode, strict),
    transcriptTimestamps: parseOptionalBoolean(timestamps, strict, "--timestamps"),
    transcriptDiarization: parseOptionalSetting(diarize, parseDiarizationMode, strict),
    forceSummary: forceSummaryResolved,
    timeoutMs,
    retries: retriesResolved,
    maxOutputTokensArg,
    transcriber: transcriberOverride,
    autoCliFallbackEnabled,
    autoCliOrder: autoCliOrderResolved,
  };
}
