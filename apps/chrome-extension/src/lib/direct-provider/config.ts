import { ANTHROPIC_DEFAULT_MODEL, resolveAnthropicAlias } from "@steipete/summarize-core/runtime";
import type { DirectProvider, ProviderSettings } from "../settings";

export type DirectModelConfig = {
  provider: Exclude<DirectProvider, "github">;
  model: string;
  baseUrl: string;
  apiKey: string;
};

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
export const OPENROUTER_LUNA_MODEL = "openai/gpt-6-luna";

const DEFAULT_MODELS: Record<DirectModelConfig["provider"], string> = {
  openai: "gpt-6-luna",
  openrouter: OPENROUTER_LUNA_MODEL,
  anthropic: ANTHROPIC_DEFAULT_MODEL,
  google: "gemini-3-flash",
  xai: "grok-4-fast-non-reasoning",
  zai: "glm-4.5-flash",
  nvidia: "meta/llama-3.3-70b-instruct",
  minimax: "MiniMax-M2.1",
  ollama: "llama3.2",
};

const DEFAULT_BASE_URLS: Record<DirectModelConfig["provider"], string> = {
  openai: "https://api.openai.com/v1",
  openrouter: OPENROUTER_BASE_URL,
  anthropic: "https://api.anthropic.com",
  google: "https://generativelanguage.googleapis.com/v1beta",
  xai: "https://api.x.ai/v1",
  zai: "https://api.z.ai/api/paas/v4",
  nvidia: "https://integrate.api.nvidia.com/v1",
  minimax: "https://api.minimax.io/v1",
  ollama: "http://localhost:11434/v1",
};

const PROVIDER_LABELS: Record<DirectModelConfig["provider"], string> = {
  openai: "OpenAI",
  openrouter: "OpenRouter",
  anthropic: "Anthropic",
  google: "Google Gemini",
  xai: "xAI",
  zai: "Z.AI",
  nvidia: "NVIDIA",
  minimax: "MiniMax",
  ollama: "Ollama",
};

function assertActiveProvider(
  provider: DirectProvider | "github-copilot",
): asserts provider is DirectModelConfig["provider"] {
  if (provider === "github" || provider === "github-copilot") {
    throw new Error(
      "The GitHub Models provider is retired (July 30, 2026). Choose another provider in Settings > Runtime.",
    );
  }
}

function trimTrailingSlash(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

function providerKey(settings: ProviderSettings, provider: DirectProvider): string {
  return settings.apiKeys[provider]?.trim() ?? "";
}

function splitModelId(rawModel: string): {
  provider: DirectProvider | null;
  model: string;
} {
  const trimmed = rawModel.trim();
  const slash = trimmed.indexOf("/");
  if (slash <= 0) return { provider: null, model: trimmed };
  const prefix = trimmed.slice(0, slash).toLowerCase();
  assertActiveProvider(prefix as DirectProvider | "github-copilot");
  if (!Object.hasOwn(PROVIDER_LABELS, prefix)) return { provider: null, model: trimmed };
  return { provider: prefix as DirectProvider, model: trimmed.slice(slash + 1) };
}

export function providerLabel(provider: DirectProvider): string {
  if (provider === "github") return "GitHub Models (retired)";
  return PROVIDER_LABELS[provider];
}

export function resolveDirectProviderForModel(
  rawModel: string,
  fallbackProvider: DirectProvider,
): DirectProvider {
  const { provider, model } = splitModelId(rawModel);
  if (model.toLowerCase() === "free") return "openrouter";
  if (provider) return provider;
  assertActiveProvider(fallbackProvider);
  return fallbackProvider;
}

function resolveAutoProvider(settings: ProviderSettings): DirectProvider {
  const configured = settings.provider;
  assertActiveProvider(configured);
  if (configured === "ollama" || providerKey(settings, configured)) return configured;
  throw new Error(
    `Add an API key for ${providerLabel(configured)} in Settings > Runtime before using Auto.`,
  );
}

export function resolveDirectModel(
  rawModel: string,
  settings: ProviderSettings,
): DirectModelConfig {
  const parsed = splitModelId(rawModel);
  const requestedModel = parsed.model.toLowerCase();
  const provider =
    requestedModel === "free" ? "openrouter" : (parsed.provider ?? resolveAutoProvider(settings));
  assertActiveProvider(provider);
  const configuredBaseUrl = settings.baseUrls[provider]?.trim();
  const baseUrl = trimTrailingSlash(configuredBaseUrl || DEFAULT_BASE_URLS[provider]);
  const defaultModel =
    provider === "openrouter" && baseUrl !== OPENROUTER_BASE_URL
      ? "openai/gpt-5-mini"
      : DEFAULT_MODELS[provider];
  const model =
    !parsed.model || requestedModel === "auto" || requestedModel === "gpt-fast"
      ? defaultModel
      : requestedModel === "free" && provider === "openrouter"
        ? "openrouter/free"
        : parsed.model;
  const apiKey = providerKey(settings, provider) || (provider === "ollama" ? "ollama" : "");
  if (!apiKey) {
    throw new Error(`Add an API key for ${providerLabel(provider)} in Settings > Runtime.`);
  }
  return {
    provider,
    model: provider === "anthropic" ? (resolveAnthropicAlias(model, baseUrl) ?? model) : model,
    apiKey,
    baseUrl,
  };
}
