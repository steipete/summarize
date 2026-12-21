import { parseModelConfig, parseModelsConfig } from "./config/model.js";
import { definedFields } from "./config/parse-helpers.js";
import { readParsedConfigFile, resolveSummarizeConfigPath } from "./config/read.js";
import {
  parseApiKeysConfig,
  parseCacheConfig,
  parseCliConfig,
  parseEnvConfig,
  parseLoggingConfig,
  parseMediaConfig,
  parseOpenAiConfig,
  parseOutputConfig,
  parseProviderBaseUrlConfig,
  parseSlidesConfig,
  parseUiConfig,
} from "./config/sections.js";
import { parseSpeakersConfig } from "./config/speakers.js";
import type { SummarizeConfig } from "./config/types.js";
import { parseDurationMs } from "./flags.js";
import { CliError } from "./locale.js";

export type {
  AnthropicConfig,
  ApiKeysConfig,
  AutoRule,
  AutoRuleKind,
  CliAutoFallbackConfig,
  CliConfig,
  CliMagicAutoConfig,
  CliProvider,
  CliProviderConfig,
  EnvConfig,
  GoogleConfig,
  LoggingConfig,
  LoggingFormat,
  LoggingLevel,
  MediaCacheConfig,
  MediaCacheVerifyMode,
  ModelConfig,
  NvidiaConfig,
  OllamaConfig,
  OpenAiConfig,
  SpeakerAnchorConfig,
  SpeakerProfileConfig,
  SpeakerSourceConfig,
  SpeakersConfig,
  SummarizeConfig,
  VideoMode,
  XaiConfig,
  ZaiConfig,
} from "./config/types.js";

export { mergeConfigEnv, resolveConfigEnv } from "./config/env.js";

export function loadSummarizeConfig({ env }: { env: Record<string, string | undefined> }): {
  config: SummarizeConfig | null;
  path: string | null;
} {
  const path = resolveSummarizeConfigPath(env);
  if (!path) return { config: null, path: null };
  const parsed = readParsedConfigFile(path);
  if (!parsed) return { config: null, path };

  const model = parseModelConfig(parsed.model, path, "model");

  const language = readText(parsed.language, path, "language");
  const prompt = readText(parsed.prompt, path, "prompt");
  const timeout = readText(parsed.timeout, path, "timeout");
  if (timeout) {
    try {
      parseDurationMs(timeout);
    } catch (error) {
      throw new CliError("error.configTimeout", { path, value: timeout }, { cause: error });
    }
  }
  const models = parseModelsConfig(parsed, path);
  const cache = parseCacheConfig(parsed, path);
  const media = parseMediaConfig(parsed);
  const slides = parseSlidesConfig(parsed, path);
  const speakers = parseSpeakersConfig(parsed, path);
  const cli = parseCliConfig(parsed, path);
  const output = parseOutputConfig(parsed, path);
  const ui = parseUiConfig(parsed, path);
  const logging = parseLoggingConfig(parsed, path);
  const openai = parseOpenAiConfig(parsed, path);

  const providerConfigs: Partial<SummarizeConfig> = {};
  for (const provider of [
    "nvidia",
    "minimax",
    "anthropic",
    "google",
    "xai",
    "zai",
    "ollama",
  ] as const) {
    const providerConfig = parseProviderBaseUrlConfig(parsed[provider], path, provider);
    if (providerConfig) providerConfigs[provider] = providerConfig;
  }

  const configEnv = parseEnvConfig(parsed, path);
  const apiKeys = parseApiKeysConfig(parsed, path);

  return {
    config: definedFields({
      model,
      language,
      prompt,
      timeout,
      cache,
      models,
      media,
      slides,
      speakers,
      output,
      ui,
      cli,
      openai,
      ...providerConfigs,
      logging,
      env: configEnv,
      apiKeys,
    }),
    path,
  };
}

function readText(value: unknown, path: string, field: "language" | "prompt" | "timeout") {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new CliError("error.configField", { path, field, constraint: "string" });
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new CliError("error.configField", { path, field, constraint: "empty" });
  }
  return trimmed;
}
