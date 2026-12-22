import { parseAgyModel } from "../agy-model.js";
import { parseLengthArg } from "../flags.js";
import { CLI_PROVIDERS } from "../llm/provider-registry.js";
import { isCliThemeName, listCliThemes } from "../tty/theme.js";
import { LEGACY_API_KEY_ENV_MAP } from "./legacy-api-keys.js";
import {
  definedFields,
  isRecord,
  parseModelRequestOptions,
  parseCliProvider,
  parseLoggingFormat,
  parseLoggingLevel,
  trimmedString,
  parseOptionalBoolean,
  parseOptionalNonEmptyString,
  parseOptionalNumber,
  parseStringArray,
} from "./parse-helpers.js";
import type {
  ApiKeysConfig,
  CliAutoFallbackConfig,
  CliConfig,
  CliProvider,
  CliProviderConfig,
  EmbeddedVideoMode,
  EnvConfig,
  LoggingConfig,
  MediaCacheConfig,
  OpenAiConfig,
  VideoMode,
} from "./types.js";

function optionalSection<T extends object>(fields: T): Partial<T> | undefined {
  const section = definedFields(fields);
  return Object.keys(section).length ? section : undefined;
}

export function parseProviderBaseUrlConfig(
  raw: unknown,
  path: string,
  providerName: string,
): { baseUrl: string } | undefined {
  if (typeof raw === "undefined") return undefined;
  if (!isRecord(raw)) {
    throw new Error(`Invalid config file ${path}: "${providerName}" must be an object.`);
  }
  const baseUrl = trimmedString(raw.baseUrl);
  return typeof baseUrl === "string" ? { baseUrl } : undefined;
}

function parseCliProviderList(
  raw: unknown,
  path: string,
  label: string,
): CliProvider[] | undefined {
  if (!Array.isArray(raw)) {
    throw new Error(`Invalid config file ${path}: "${label}" must be an array.`);
  }
  const providers: CliProvider[] = [];
  for (const entry of raw) {
    const parsed = parseCliProvider(entry, path);
    if (!providers.includes(parsed)) providers.push(parsed);
  }
  return providers.length > 0 ? providers : undefined;
}

function parseCliProviderConfig(raw: unknown, path: string, label: string): CliProviderConfig {
  if (!isRecord(raw)) {
    throw new Error(`Invalid config file ${path}: "cli.${label}" must be an object.`);
  }
  if (typeof raw.enabled !== "undefined") {
    throw new Error(
      `Invalid config file ${path}: "cli.${label}.enabled" is not supported. Use "cli.enabled" instead.`,
    );
  }
  const binary = trimmedString(raw.binary);
  const model =
    label === "agy" && raw.model !== undefined
      ? parseAgyModel(raw.model)
      : trimmedString(raw.model);
  const extraArgs =
    typeof raw.extraArgs === "undefined"
      ? undefined
      : parseStringArray(raw.extraArgs, path, `cli.${label}.extraArgs`);
  const isolated = parseOptionalBoolean(raw.isolated, path, `cli.${label}.isolated`);
  return definedFields({
    binary,
    model: model || undefined,
    extraArgs: extraArgs?.length ? extraArgs : undefined,
    isolated,
  });
}

function parseCliAutoFallbackConfig(
  raw: unknown,
  path: string,
  label: string,
): CliAutoFallbackConfig {
  if (!isRecord(raw)) {
    throw new Error(`Invalid config file ${path}: "cli.${label}" must be an object.`);
  }
  const enabled = parseOptionalBoolean(raw.enabled, path, `cli.${label}.enabled`);
  const onlyWhenNoApiKeys = parseOptionalBoolean(
    raw.onlyWhenNoApiKeys,
    path,
    `cli.${label}.onlyWhenNoApiKeys`,
  );
  const order =
    typeof raw.order === "undefined"
      ? undefined
      : parseCliProviderList(raw.order, path, `cli.${label}.order`);
  return definedFields({ enabled, onlyWhenNoApiKeys, order });
}

function cacheFields(value: Record<string, unknown>, path: string, label: "cache" | "cache.media") {
  return {
    enabled: typeof value.enabled === "boolean" ? value.enabled : undefined,
    maxMb: parseOptionalNumber(value.maxMb, path, `${label}.maxMb`, {
      validate: (entry) => entry > 0,
    }),
    ttlDays: parseOptionalNumber(value.ttlDays, path, `${label}.ttlDays`, {
      validate: (entry) => entry > 0,
    }),
    path: parseOptionalNonEmptyString(value.path, path, `${label}.path`),
  };
}

function parseMediaCacheConfig(raw: unknown, path: string): MediaCacheConfig | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    throw new Error(`Invalid config file ${path}: "cache.media" must be an object.`);
  }
  const fields = cacheFields(raw, path, "cache.media");
  const verify = trimmedString(raw.verify)?.toLowerCase();
  if (verify !== undefined && verify !== "none" && verify !== "size" && verify !== "hash") {
    throw new Error(
      `Invalid config file ${path}: "cache.media.verify" must be one of "none", "size", "hash".`,
    );
  }
  return optionalSection<MediaCacheConfig>({ ...fields, verify });
}

export function parseCacheConfig(root: Record<string, unknown>, path: string) {
  const value = root.cache;
  if (value === undefined) return undefined;
  if (!isRecord(value)) {
    throw new Error(`Invalid config file ${path}: "cache" must be an object.`);
  }
  return optionalSection({
    ...cacheFields(value, path, "cache"),
    media: parseMediaCacheConfig(value.media, path),
  });
}

export function parseMediaConfig(root: Record<string, unknown>) {
  const value = root.media;
  if (!isRecord(value)) return undefined;
  const videoMode =
    value.videoMode === "auto" ||
    value.videoMode === "transcript" ||
    value.videoMode === "understand"
      ? (value.videoMode as VideoMode)
      : undefined;
  const embeddedVideo =
    value.embeddedVideo === "auto" ||
    value.embeddedVideo === "off" ||
    value.embeddedVideo === "prefer" ||
    value.embeddedVideo === "both"
      ? (value.embeddedVideo as EmbeddedVideoMode)
      : undefined;
  return videoMode || embeddedVideo ? { videoMode, embeddedVideo } : undefined;
}

export function parseSlidesConfig(root: Record<string, unknown>, path: string) {
  const value = root.slides;
  if (typeof value === "undefined") return undefined;
  if (!isRecord(value)) {
    throw new Error(`Invalid config file ${path}: "slides" must be an object.`);
  }
  const enabled = typeof value.enabled === "boolean" ? value.enabled : undefined;
  const ocr = typeof value.ocr === "boolean" ? value.ocr : undefined;
  const dir = parseOptionalNonEmptyString(value.dir, path, "slides.dir");
  const sceneThreshold = parseOptionalNumber(value.sceneThreshold, path, "slides.sceneThreshold", {
    validate: (entry) => entry >= 0.1 && entry <= 1,
    expectation: "a number between 0.1 and 1.0",
  });
  const max = parseOptionalNumber(value.max, path, "slides.max", {
    validate: (entry) => Number.isInteger(entry) && entry > 0,
    expectation: "an integer",
  });
  const minDuration = parseOptionalNumber(value.minDuration, path, "slides.minDuration", {
    validate: (entry) => entry >= 0,
  });
  return optionalSection({ enabled, ocr, dir, sceneThreshold, max, minDuration });
}

export function parseCliConfig(root: Record<string, unknown>, path: string): CliConfig | undefined {
  const value = root.cli;
  if (!isRecord(value)) return undefined;

  if (typeof value.disabled !== "undefined") {
    throw new Error(
      `Invalid config file ${path}: "cli.disabled" is not supported. Use "cli.enabled" instead.`,
    );
  }
  const enabled =
    typeof value.enabled !== "undefined"
      ? parseCliProviderList(value.enabled, path, "cli.enabled")
      : undefined;
  const providers: Partial<Record<CliProvider, CliProviderConfig>> = {};
  for (const provider of CLI_PROVIDERS) {
    if (value[provider]) {
      providers[provider] = parseCliProviderConfig(value[provider], path, provider);
    }
  }
  if (typeof value.autoFallback !== "undefined" && typeof value.magicAuto !== "undefined") {
    throw new Error(
      `Invalid config file ${path}: use only one of "cli.autoFallback" or legacy "cli.magicAuto".`,
    );
  }
  const fallbackKey = value.autoFallback === undefined ? "magicAuto" : "autoFallback";
  const autoFallback =
    value[fallbackKey] === undefined
      ? undefined
      : parseCliAutoFallbackConfig(value[fallbackKey], path, fallbackKey);
  const promptOverride = trimmedString(value.promptOverride);
  const allowTools = typeof value.allowTools === "boolean" ? value.allowTools : undefined;
  const cwd = trimmedString(value.cwd);
  const extraArgs =
    typeof value.extraArgs === "undefined"
      ? undefined
      : parseStringArray(value.extraArgs, path, "cli.extraArgs");

  return optionalSection({
    enabled,
    ...providers,
    autoFallback,
    promptOverride,
    allowTools,
    cwd,
    extraArgs: extraArgs?.length ? extraArgs : undefined,
  });
}

export function parseOutputConfig(root: Record<string, unknown>, path: string) {
  const value = root.output;
  if (typeof value === "undefined") return undefined;
  if (!isRecord(value)) {
    throw new Error(`Invalid config file ${path}: "output" must be an object.`);
  }
  const language = trimmedString(value.language);
  const length = (() => {
    if (typeof value.length === "undefined") return undefined;
    if (typeof value.length !== "string") {
      throw new Error(`Invalid config file ${path}: "output.length" must be a string.`);
    }
    const trimmed = value.length.trim();
    if (!trimmed) {
      throw new Error(`Invalid config file ${path}: "output.length" must not be empty.`);
    }
    try {
      parseLengthArg(trimmed);
    } catch (error) {
      throw new Error(
        `Invalid config file ${path}: "output.length" is invalid: ${(error as Error).message}`,
      );
    }
    return trimmed;
  })();
  return optionalSection({ language, length });
}

export function parseUiConfig(root: Record<string, unknown>, path: string) {
  const value = root.ui;
  if (typeof value === "undefined") return undefined;
  if (!isRecord(value)) {
    throw new Error(`Invalid config file ${path}: "ui" must be an object.`);
  }
  const themeRaw = typeof value.theme === "string" ? value.theme.trim().toLowerCase() : "";
  if (themeRaw && !isCliThemeName(themeRaw)) {
    throw new Error(
      `Invalid config file ${path}: "ui.theme" must be one of ${listCliThemes().join(", ")}.`,
    );
  }
  const theme = themeRaw.length > 0 ? themeRaw : undefined;
  return theme ? { theme } : undefined;
}

export function parseLoggingConfig(
  root: Record<string, unknown>,
  path: string,
): LoggingConfig | undefined {
  const value = root.logging;
  if (typeof value === "undefined") return undefined;
  if (!isRecord(value)) {
    throw new Error(`Invalid config file ${path}: "logging" must be an object.`);
  }
  const enabled = typeof value.enabled === "boolean" ? value.enabled : undefined;
  const level =
    typeof value.level === "undefined" ? undefined : parseLoggingLevel(value.level, path);
  const format =
    typeof value.format === "undefined" ? undefined : parseLoggingFormat(value.format, path);
  const file = parseOptionalNonEmptyString(value.file, path, "logging.file");
  const maxMb = parseOptionalNumber(value.maxMb, path, "logging.maxMb", {
    validate: (entry) => entry > 0,
  });
  const parsedMaxFiles = parseOptionalNumber(value.maxFiles, path, "logging.maxFiles", {
    validate: (entry) => entry > 0,
  });
  const maxFiles = typeof parsedMaxFiles === "number" ? Math.trunc(parsedMaxFiles) : undefined;
  return optionalSection({ enabled, level, format, file, maxMb, maxFiles });
}

export function parseOpenAiConfig(
  root: Record<string, unknown>,
  path: string,
): OpenAiConfig | undefined {
  const value = root.openai;
  if (typeof value === "undefined") return undefined;
  if (!isRecord(value)) {
    throw new Error(`Invalid config file ${path}: "openai" must be an object.`);
  }
  const baseUrl = trimmedString(value.baseUrl);
  const useChatCompletions =
    typeof value.useChatCompletions === "boolean" ? value.useChatCompletions : undefined;
  const requestOptions = parseModelRequestOptions(value, path, "openai");
  const whisperUsdPerMinuteRaw = value.whisperUsdPerMinute;
  const whisperUsdPerMinute =
    typeof whisperUsdPerMinuteRaw === "number" &&
    Number.isFinite(whisperUsdPerMinuteRaw) &&
    whisperUsdPerMinuteRaw > 0
      ? whisperUsdPerMinuteRaw
      : undefined;

  return optionalSection({ baseUrl, useChatCompletions, ...requestOptions, whisperUsdPerMinute });
}

export function parseEnvConfig(root: Record<string, unknown>, path: string): EnvConfig | undefined {
  const value = root.env;
  if (typeof value === "undefined") return undefined;
  if (!isRecord(value)) {
    throw new Error(`Invalid config file ${path}: "env" must be an object.`);
  }
  const env: EnvConfig = {};
  for (const [rawKey, rawValue] of Object.entries(value)) {
    const key = rawKey.trim();
    if (key.length === 0) {
      throw new Error(`Invalid config file ${path}: "env" contains an empty key.`);
    }
    if (typeof rawValue !== "string") {
      throw new Error(`Invalid config file ${path}: "env.${rawKey}" must be a string.`);
    }
    env[key] = rawValue;
  }
  return Object.keys(env).length > 0 ? env : undefined;
}

export function parseApiKeysConfig(
  root: Record<string, unknown>,
  path: string,
): ApiKeysConfig | undefined {
  const value = root.apiKeys;
  if (typeof value === "undefined") return undefined;
  if (!isRecord(value)) {
    throw new Error(`Invalid config file ${path}: "apiKeys" must be an object.`);
  }
  const keys: Record<string, string> = {};
  for (const [key, val] of Object.entries(value)) {
    const normalizedKey = key.trim().toLowerCase();
    if (!Object.hasOwn(LEGACY_API_KEY_ENV_MAP, normalizedKey)) {
      throw new Error(`Invalid config file ${path}: unknown apiKeys provider "${key}".`);
    }
    if (typeof val !== "string" || val.trim().length === 0) {
      throw new Error(`Invalid config file ${path}: "apiKeys.${key}" must be a non-empty string.`);
    }
    keys[normalizedKey] = val.trim();
  }
  return Object.keys(keys).length > 0 ? (keys as ApiKeysConfig) : undefined;
}
