import type { ModelRequestOptionsInput } from "../llm/model-options.js";
import type { CliProvider } from "../llm/provider-registry.js";
import type { LEGACY_API_KEY_ENV_MAP } from "./legacy-api-keys.js";

export type { CliProvider };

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
export type CliConfig = Partial<Record<CliProvider, CliProviderConfig>> & {
  enabled?: CliProvider[];
  autoFallback?: CliAutoFallbackConfig;
  magicAuto?: CliAutoFallbackConfig;
  promptOverride?: string;
  allowTools?: boolean;
  cwd?: string;
  extraArgs?: string[];
};

export type OpenAiConfig = ModelRequestOptionsInput & {
  baseUrl?: string;
  useChatCompletions?: boolean;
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

export type AutoRule = {
  /** Omit to match all input kinds. */
  when?: AutoRuleKind[];
  candidates?: string[];
  /** Use the first matching token range. */
  bands?: Array<{
    token?: { min?: number; max?: number };
    candidates: string[];
  }>;
};

export type ModelConfig =
  | ({ id: string } & ModelRequestOptionsInput)
  | { mode: "auto"; rules?: AutoRule[] }
  | { name: string };

export type SummarizeConfig = {
  model?: ModelConfig;
  language?: string;
  prompt?: string;
  cache?: {
    enabled?: boolean;
    maxMb?: number;
    ttlDays?: number;
    path?: string;
    media?: MediaCacheConfig;
  };
  /** The CLI reserves the preset name "auto". */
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
  timeout?: string;
  output?: {
    language?: string;
    length?: string;
  };
  ui?: { theme?: string };
  cli?: CliConfig;
  openai?: OpenAiConfig;
  nvidia?: ProviderEndpoint;
  minimax?: ProviderEndpoint;
  anthropic?: ProviderEndpoint;
  google?: ProviderEndpoint;
  xai?: ProviderEndpoint;
  zai?: ProviderEndpoint;
  ollama?: ProviderEndpoint;
  logging?: LoggingConfig;
  /** Nonblank process variables take priority over env, then legacy apiKeys. */
  env?: EnvConfig;
  apiKeys?: ApiKeysConfig;
};
