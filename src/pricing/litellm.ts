import fs from "node:fs/promises";
import path from "node:path";
import { bedrockClaudeProfile, openRouterClaudeBaseId } from "@steipete/summarize-core/runtime";
import {
  type LiteLlmCatalog,
  type LiteLlmLoadResult,
  loadLiteLlmCatalog as loadLiteLlmCatalogTokentally,
  resolveLiteLlmMaxInputTokens as resolveLiteLlmMaxInputTokensTokentally,
  resolveLiteLlmMaxOutputTokens as resolveLiteLlmMaxOutputTokensTokentally,
  resolveLiteLlmPricing as resolveLiteLlmPricingTokentally,
} from "tokentally/node";
import { getCurrentAnthropicModel, usesLongHaikuPricing } from "../llm/anthropic-catalog.js";
import { getOpenAiGpt6Model } from "../llm/openai-catalog.js";

function withDefaultCacheDir(
  env: Record<string, string | undefined>,
): Record<string, string | undefined> {
  if (typeof env.TOKENTALLY_CACHE_DIR === "string" && env.TOKENTALLY_CACHE_DIR.trim().length > 0) {
    return env;
  }
  const home = env.HOME?.trim();
  if (!home) return env;
  return { ...env, TOKENTALLY_CACHE_DIR: path.join(home, ".summarize", "cache") };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type { LiteLlmCatalog, LiteLlmLoadResult };

export async function loadLiteLlmCatalog({
  env,
  fetchImpl,
  nowMs = Date.now(),
}: {
  env: Record<string, string | undefined>;
  fetchImpl: typeof fetch;
  nowMs?: number;
}): Promise<LiteLlmLoadResult> {
  return loadLiteLlmCatalogTokentally({
    env: withDefaultCacheDir(env),
    fetchImpl,
    nowMs,
  });
}

export async function loadCachedLiteLlmCatalog({
  env,
}: {
  env: Record<string, string | undefined>;
}): Promise<LiteLlmCatalog | null> {
  const cacheDir = withDefaultCacheDir(env).TOKENTALLY_CACHE_DIR?.trim();
  if (!cacheDir) return null;
  const catalogPath = path.join(cacheDir, "litellm-model_prices_and_context_window.json");
  try {
    const raw = await fs.readFile(catalogPath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return isRecord(parsed) ? (parsed as LiteLlmCatalog) : null;
  } catch {
    return null;
  }
}

export type LlmPerTokenPricing = {
  inputUsdPerToken: number;
  outputUsdPerToken: number;
  cachedInputUsdPerToken?: number;
  cacheCreationInputUsdPerToken?: number;
  cacheCreation1hUsdPerToken?: number;
};

function builtInModel(modelId: string, inputTokens?: number | null) {
  return (
    getOpenAiGpt6Model(modelId.replace(/^openai\//, "")) ??
    getCurrentAnthropicModel(modelId, inputTokens ?? 0)
  );
}

function hasVariableRouterRate(modelId: string) {
  return /:(?:nitro|floor|online)(?=:|$)/.test(modelId);
}

function gatewayClaudePricing(catalog: LiteLlmCatalog, modelId: string, promptTokens: number) {
  // OpenRouter requests reach the OpenAI-compatible transport as openai/author/slug.
  const slug = modelId.replace(/^(?:openai|openrouter)\//, "");
  const gateway = slug !== modelId && slug.startsWith("anthropic/");
  const wireId = modelId.replace(/^anthropic\//, "");
  if (!gateway && !bedrockClaudeProfile(modelId)) return null;
  const baseSlug = hasVariableRouterRate(slug) ? slug : openRouterClaudeBaseId(slug);
  const row = gateway
    ? (catalog[modelId] ??
      catalog[`openrouter/${slug}`] ??
      catalog[slug] ??
      catalog[`openrouter/${baseSlug}`] ??
      catalog[baseSlug])
    : (catalog[modelId] ?? catalog[wireId]);
  if (!row) return null;
  // TokenTally only reads the standard tier. Never substitute it for a long prompt.
  const suffix = usesLongHaikuPricing(modelId, promptTokens) ? "_above_100k_tokens" : "";
  const tier = Object.fromEntries(
    Object.entries(row)
      .filter(([key]) => key.endsWith(suffix))
      .map(([key, value]) => [key.slice(0, key.length - suffix.length), value]),
  );
  const pricing = resolveLiteLlmPricingTokentally({ [modelId]: tier }, modelId);
  if (!pricing) return null;
  const hourly = tier.cache_creation_input_token_cost_above_1hr;
  return {
    ...pricing,
    cacheCreation1hUsdPerToken:
      typeof hourly === "number" && Number.isFinite(hourly) && hourly >= 0 ? hourly : undefined,
  };
}

export function resolveLiteLlmPricingForModelId(
  catalog: LiteLlmCatalog,
  modelId: string,
  inputTokens?: number | null,
): LlmPerTokenPricing | null {
  const model = builtInModel(modelId, inputTokens);
  if (model) {
    const profile = bedrockClaudeProfile(modelId);
    // A bare Bedrock wire ID can be billed in different regions, including GovCloud.
    if (profile === "unprefixed") return null;
    const gateway = gatewayClaudePricing(catalog, modelId, inputTokens ?? 0);
    if (!gateway && (profile === "us-gov" || hasVariableRouterRate(modelId))) return null;
    const inputUsdPerToken = gateway?.inputUsdPerToken ?? model.cost.input / 1_000_000;
    return {
      inputUsdPerToken,
      outputUsdPerToken: gateway?.outputUsdPerToken ?? model.cost.output / 1_000_000,
      ...(model.provider === "anthropic"
        ? {
            cachedInputUsdPerToken:
              gateway?.cachedInputUsdPerToken ??
              inputUsdPerToken * (model.cost.cacheRead / model.cost.input),
            cacheCreationInputUsdPerToken:
              gateway?.cacheCreationInputUsdPerToken ?? inputUsdPerToken * 1.25,
            cacheCreation1hUsdPerToken: gateway?.cacheCreation1hUsdPerToken ?? inputUsdPerToken * 2,
          }
        : {}),
    };
  }
  return resolveLiteLlmPricingTokentally(catalog, modelId);
}

export function resolveLiteLlmMaxOutputTokensForModelId(
  catalog: LiteLlmCatalog,
  modelId: string,
): number | null {
  if (builtInModel(modelId)) return 128_000;
  return resolveLiteLlmMaxOutputTokensTokentally(catalog, modelId);
}

export function resolveLiteLlmMaxInputTokensForModelId(
  catalog: LiteLlmCatalog,
  modelId: string,
): number | null {
  if (getOpenAiGpt6Model(modelId.replace(/^openai\//, ""))) return 922_000;
  if (getCurrentAnthropicModel(modelId)) return 1_000_000;
  return resolveLiteLlmMaxInputTokensTokentally(catalog, modelId);
}
