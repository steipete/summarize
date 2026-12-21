import type {
  ModelRequestOptions,
  OpenAiReasoningEffort,
  OpenAiTextVerbosity,
} from "../llm/model-options.js";
import type { CliProvider } from "../llm/provider-registry.js";
import type { LEGACY_API_KEY_ENV_MAP } from "./legacy-api-keys.js";

export type { CliProvider, ModelRequestOptions, OpenAiReasoningEffort, OpenAiTextVerbosity };

export type AutoRuleKind = "text" | "website" | "youtube" | "image" | "video" | "file";
export type VideoMode = "auto" | "transcript" | "understand";
export type EmbeddedVideoMode = "auto" | "off" | "prefer" | "both";
export type CliProviderConfig = {
  binary?: string;
  extraArgs?: string[];
  isolated?: boolean;
  model?: string;
};
export type CliAutoFallbackConfig = {
  enabled?: boolean;
  onlyWhenNoApiKeys?: boolean;
  order?: CliProvider[];
};
export type CliMagicAutoConfig = CliAutoFallbackConfig;
export type CliConfig = Partial<Record<CliProvider, CliProviderConfig>> & {
  enabled?: CliProvider[];
  autoFallback?: CliAutoFallbackConfig;
  magicAuto?: CliAutoFallbackConfig;
  promptOverride?: string;
  allowTools?: boolean;
  cwd?: string;
  extraArgs?: string[];
};

export type OpenAiConfig = {
  /**
   * Override the OpenAI-compatible API base URL (e.g. a proxy, OpenRouter, or a local gateway).
   *
   * Prefer env `OPENAI_BASE_URL` when you need per-run overrides.
   */
  baseUrl?: string;
  useChatCompletions?: boolean;
  serviceTier?: string;
  reasoningEffort?: OpenAiReasoningEffort;
  thinking?: OpenAiReasoningEffort;
  textVerbosity?: OpenAiTextVerbosity;
  /**
   * USD per minute for OpenAI Whisper transcription cost estimation.
   *
   * Default: 0.006 (per OpenAI pricing as of 2025-12-24).
   */
  whisperUsdPerMinute?: number;
};

export type MediaCacheVerifyMode = "none" | "size" | "hash";
export type MediaCacheConfig = {
  enabled?: boolean;
  maxMb?: number;
  ttlDays?: number;
  path?: string;
  verify?: MediaCacheVerifyMode;
};

export type SpeakerAnchorConfig = {
  at: string;
  name: string;
};

export type SpeakerProfileConfig = {
  host?: string;
  knownSpeakers?: string[];
  context?: string;
  model?: string;
  minimumConfidence?: number;
  autoIdentify?: boolean;
};

export type SpeakerSourceConfig = {
  profile?: string;
  anchors?: SpeakerAnchorConfig[];
  transcriptHash?: string;
  mappings?: Record<string, string>;
};

export type SpeakersConfig = {
  defaultProfile?: string;
  autoIdentify?: boolean;
  model?: string;
  minimumConfidence?: number;
  profiles?: Record<string, SpeakerProfileConfig>;
  sources?: Record<string, SpeakerSourceConfig>;
};

type ProviderEndpoint = { baseUrl?: string };

/** The corresponding environment variable overrides each provider URL. */
export type AnthropicConfig = ProviderEndpoint;
export type GoogleConfig = ProviderEndpoint;
export type NvidiaConfig = ProviderEndpoint;

export type ApiKeysConfig = Partial<Record<keyof typeof LEGACY_API_KEY_ENV_MAP, string>>;

export type EnvConfig = Record<string, string>;

export type LoggingLevel = "debug" | "info" | "warn" | "error";
export type LoggingFormat = "json" | "pretty";
export type LoggingConfig = {
  enabled?: boolean;
  level?: LoggingLevel;
  format?: LoggingFormat;
  file?: string;
  maxMb?: number;
  maxFiles?: number;
};

export type XaiConfig = ProviderEndpoint;
export type ZaiConfig = ProviderEndpoint;
export type OllamaConfig = ProviderEndpoint;
export type MinimaxConfig = ProviderEndpoint;

export type AutoRule = {
  /**
   * Input kinds this rule applies to.
   *
   * Omit for "catch-all".
   */
  when?: AutoRuleKind[];

  /**
   * Candidate model ids (ordered).
   *
   * - Native: `openai/...`, `google/...`, `xai/...`, `anthropic/...`, `zai/...`
   * - OpenRouter (forced): `openrouter/<provider>/<model>` (e.g. `openrouter/openai/gpt-6-luna`)
   */
  candidates?: string[];

  /**
   * Token-based candidate selection (ordered).
   *
   * First matching band wins.
   */
  bands?: Array<{
    token?: { min?: number; max?: number };
    candidates: string[];
  }>;
};

export type ModelConfig =
  | {
      id: string;
      serviceTier?: string;
      reasoningEffort?: OpenAiReasoningEffort;
      thinking?: OpenAiReasoningEffort;
      textVerbosity?: OpenAiTextVerbosity;
    }
  | {
      mode: "auto";
      rules?: AutoRule[];
    }
  | { name: string };

export type SummarizeConfig = {
  model?: ModelConfig;
  /**
   * Output language for summaries (default: auto = match source content language).
   *
   * Examples: "en", "de", "english", "german", "pt-BR".
   */
  language?: string;
  /**
   * Summary prompt override (replaces the built-in instruction block).
   */
  prompt?: string;
  /**
   * Cache settings for extracted content, transcripts, and summaries.
   */
  cache?: {
    enabled?: boolean;
    maxMb?: number;
    ttlDays?: number;
    path?: string;
    media?: MediaCacheConfig;
  };
  /**
   * Named model presets selectable via `--model <name>`.
   *
   * Note: `auto` is reserved and cannot be defined here.
   */
  models?: Record<string, ModelConfig>;
  media?: {
    videoMode?: VideoMode;
    embeddedVideo?: EmbeddedVideoMode;
  };
  slides?: {
    enabled?: boolean;
    ocr?: boolean;
    dir?: string;
    sceneThreshold?: number;
    max?: number;
    minDuration?: number;
  };
  speakers?: SpeakersConfig;
  /**
   * Timeout for content fetching and LLM requests (same values as `--timeout`).
   *
   * Examples: "30s", "2m", "5m". The `--timeout` flag overrides it.
   */
  timeout?: string;
  output?: {
    /**
     * Output language for the summary (e.g. "auto", "en", "de", "English").
     *
     * - "auto": match the source language (default behavior when unset)
     * - otherwise: translate the output into the requested language
     */
    language?: string;
    /**
     * Default summary length (same values as `--length`).
     *
     * Examples: "short", "long", "xl", "20k".
     */
    length?: string;
  };
  ui?: {
    /**
     * CLI theme name (e.g. "aurora", "ember", "moss", "mono").
     */
    theme?: string;
  };
  cli?: CliConfig;
  openai?: OpenAiConfig;
  nvidia?: NvidiaConfig;
  minimax?: MinimaxConfig;
  anthropic?: AnthropicConfig;
  google?: GoogleConfig;
  xai?: XaiConfig;
  zai?: ZaiConfig;
  ollama?: OllamaConfig;
  logging?: LoggingConfig;
  /**
   * Generic environment variable defaults.
   *
   * Precedence: process env > config file env.
   */
  env?: EnvConfig;
  /**
   * Legacy API key shortcuts. Prefer `env` for new configs.
   *
   * Precedence: environment variables > config file apiKeys.
   */
  apiKeys?: ApiKeysConfig;
};
