import * as piAi from "@earendil-works/pi-ai/compat";
import { resolveConfiguredBaseUrl } from "@steipete/summarize-core";
import { ANTHROPIC_CURRENT_MODELS, openRouterClaudeId } from "@steipete/summarize-core/runtime";
import type { AutoRuleKind, CliProvider, SummarizeConfig } from "./config.js";
import {
  normalizeGatewayStyleModelId,
  parseGatewayStyleModelId,
  parseModelForRequest,
} from "./llm/model-id.js";
import type { ModelRequestOptions } from "./llm/model-options.js";
import {
  envHasRequiredKey,
  isVideoUnderstandingCapableModelId,
  cliProviderForRequiredEnv,
  resolveRequiredEnvForModelId,
  type RequiredModelEnv,
} from "./llm/provider-capabilities.js";
import {
  prependCliCandidates,
  resolveCliAutoFallbackConfig,
  type ResolvedCliAutoFallbackConfig,
} from "./model-auto-cli.js";
import { resolveRuleCandidates } from "./model-auto-rules.js";
import { resolveOpenAiFastModelId } from "./model-spec.js";
import type { LiteLlmCatalog } from "./pricing/litellm.js";
import {
  resolveLiteLlmMaxInputTokensForModelId,
  resolveLiteLlmPricingForModelId,
} from "./pricing/litellm.js";

export { resolveCliAutoFallbackConfig };
export type { ResolvedCliAutoFallbackConfig };

export type AutoSelectionInput = {
  kind: AutoRuleKind;
  promptTokens: number | null;
  desiredOutputTokens: number | null;
  requiresVideoUnderstanding: boolean;
  env: Record<string, string | undefined>;
  config: SummarizeConfig | null;
  catalog: LiteLlmCatalog | null;
  openrouterProvidersFromEnv: string[] | null;
  openrouterModelIds?: string[] | null;
  cliAvailability?: Partial<Record<CliProvider, boolean>>;
  isImplicitAutoSelection?: boolean;
  allowAutoCliFallback?: boolean;
  lastSuccessfulCliProvider?: CliProvider | null;
};

export type AutoModelAttempt = {
  transport: "native" | "openrouter" | "cli";
  userModelId: string;
  llmModelId: string | null;
  openrouterProviders: string[] | null;
  forceOpenRouter: boolean;
  requiredEnv: RequiredModelEnv;
  requestOptions?: ModelRequestOptions;
  debug: string;
};

type OpenRouterModelIndex = {
  byId: Map<string, string>;
  bySlug: Map<string, Set<string>>;
  bySlugNormalized: Map<string, Set<string>>;
};

let cachedOpenRouterIndex: OpenRouterModelIndex | null | undefined;

function buildOpenRouterModelIndex(modelIds: string[]): OpenRouterModelIndex {
  const byId = new Map<string, string>();
  const bySlug = new Map<string, Set<string>>();
  const bySlugNormalized = new Map<string, Set<string>>();
  for (const raw of modelIds) {
    const trimmed = raw.trim();
    if (trimmed.length === 0) continue;
    if (!trimmed.includes("/")) continue;
    const normalized = trimmed.toLowerCase();
    // Preserve original casing for display while indexing by lowercase.
    if (!byId.has(normalized)) byId.set(normalized, trimmed);
    const slash = normalized.indexOf("/");
    if (slash === -1 || slash === normalized.length - 1) continue;
    const slug = normalized.slice(slash + 1);
    let matches = bySlug.get(slug);
    if (!matches) {
      matches = new Set();
      bySlug.set(slug, matches);
    }
    matches.add(normalized);
    const normalizedSlug = normalizeSlugForMatch(slug);
    if (normalizedSlug.length > 0) {
      let normalizedMatches = bySlugNormalized.get(normalizedSlug);
      if (!normalizedMatches) {
        normalizedMatches = new Set();
        bySlugNormalized.set(normalizedSlug, normalizedMatches);
      }
      normalizedMatches.add(normalized);
    }
  }
  return { byId, bySlug, bySlugNormalized };
}

function getOpenRouterModelIndex(
  override: string[] | null | undefined,
): OpenRouterModelIndex | null {
  if (override) return buildOpenRouterModelIndex(override);
  if (cachedOpenRouterIndex !== undefined) return cachedOpenRouterIndex;
  const ids =
    typeof piAi.getModels === "function"
      ? piAi.getModels("openrouter").map((model) => model.id)
      : [];
  cachedOpenRouterIndex = buildOpenRouterModelIndex([
    ...ids,
    ...ANTHROPIC_CURRENT_MODELS.map(({ id }) => openRouterClaudeId(id)),
  ]);
  return cachedOpenRouterIndex;
}

function resolveOpenRouterModelIdForNative({
  nativeModelId,
  index,
}: {
  nativeModelId: string;
  index: OpenRouterModelIndex;
}): string | null {
  const canonical = normalizeGatewayStyleModelId(nativeModelId);
  const canonicalLower = canonical.toLowerCase();
  // Prefer exact match on canonical <provider>/<model> when OpenRouter mirrors the id.
  const direct = index.byId.get(canonicalLower);
  if (direct) return direct;
  const slash = canonicalLower.indexOf("/");
  if (slash === -1 || slash === canonicalLower.length - 1) return null;
  // Fall back to a unique slug match (author differs, e.g. xai → x-ai).
  const slug = canonicalLower.slice(slash + 1);
  const uniqueModel = (matches?: Set<string>) => {
    if (matches?.size !== 1) return null;
    const [id] = matches;
    return index.byId.get(id) ?? null;
  };
  return (
    uniqueModel(index.bySlug.get(slug)) ??
    uniqueModel(index.bySlugNormalized.get(normalizeSlugForMatch(slug)))
  );
}

function normalizeSlugForMatch(slug: string): string {
  return slug.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function normalizeOpenRouterModelId(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (!trimmed.includes("/")) return null;
  return trimmed.toLowerCase();
}

function estimateCostUsd({
  pricing,
  promptTokens,
  outputTokens,
}: {
  pricing: { inputUsdPerToken: number; outputUsdPerToken: number } | null;
  promptTokens: number | null;
  outputTokens: number | null;
}): number | null {
  if (!pricing) return null;
  if (typeof pricing.inputUsdPerToken !== "number" || typeof pricing.outputUsdPerToken !== "number")
    return null;
  const inTok =
    typeof promptTokens === "number" && Number.isFinite(promptTokens) && promptTokens > 0
      ? promptTokens
      : 0;
  const outTok =
    typeof outputTokens === "number" && Number.isFinite(outputTokens) && outputTokens > 0
      ? outputTokens
      : 0;
  const cost = inTok * pricing.inputUsdPerToken + outTok * pricing.outputUsdPerToken;
  return Number.isFinite(cost) ? cost : null;
}

export function buildAutoModelAttempts(input: AutoSelectionInput): AutoModelAttempt[] {
  const baseCandidates = resolveRuleCandidates({
    kind: input.kind,
    promptTokens: input.promptTokens,
    config: input.config,
  });
  const candidates = prependCliCandidates({
    candidates: baseCandidates,
    config: input.config,
    env: input.env,
    isImplicitAutoSelection: input.isImplicitAutoSelection ?? false,
    allowAutoCliFallback: input.allowAutoCliFallback ?? false,
    lastSuccessfulCliProvider: input.lastSuccessfulCliProvider ?? null,
  });
  const shouldResolveOpenRouterIndex =
    !input.requiresVideoUnderstanding && envHasRequiredKey(input.env, "OPENROUTER_API_KEY");
  const openrouterIndex = shouldResolveOpenRouterIndex
    ? getOpenRouterModelIndex(input.openrouterModelIds)
    : null;

  const attempts: AutoModelAttempt[] = [];
  const addAttempt = (modelId: string, transport: AutoModelAttempt["transport"]) => {
    const openrouter = transport === "openrouter";
    const required = resolveRequiredEnvForModelId(modelId);
    const hasKey =
      transport === "cli"
        ? Boolean(input.cliAvailability?.[cliProviderForRequiredEnv(required) ?? "claude"])
        : envHasRequiredKey(input.env, required);
    if (transport === "cli" && !hasKey) return;
    const catalog = transport === "cli" ? null : input.catalog;
    const catalogModelId = openrouter ? modelId.slice("openrouter/".length) : modelId;
    const maxIn = catalog ? resolveLiteLlmMaxInputTokensForModelId(catalog, catalogModelId) : null;
    const promptTokens = input.promptTokens;
    if (
      typeof promptTokens === "number" &&
      Number.isFinite(promptTokens) &&
      typeof maxIn === "number" &&
      Number.isFinite(maxIn) &&
      maxIn > 0 &&
      promptTokens > maxIn
    ) {
      return;
    }

    const pricing = resolveLiteLlmPricingForModelId(
      catalog ?? {},
      modelId.startsWith("openrouter/anthropic/") ? modelId : catalogModelId,
      input.promptTokens,
    );
    const estimated = estimateCostUsd({
      pricing,
      promptTokens: input.promptTokens,
      outputTokens: input.desiredOutputTokens,
    });

    const openrouterModelId = openrouter ? normalizeOpenRouterModelId(catalogModelId) : null;
    if (openrouter && !openrouterModelId) return;
    const parsedLlmModelId = transport === "native" ? parseGatewayStyleModelId(modelId) : null;
    const userModelId = openrouter
      ? `openrouter/${openrouterModelId}`
      : (parsedLlmModelId?.canonical ?? modelId);
    const llmModelId = openrouter
      ? `openai/${openrouterModelId}`
      : (parsedLlmModelId?.canonical ?? null);
    const fastOpenAi =
      parsedLlmModelId?.provider === "openai"
        ? resolveOpenAiFastModelId(parsedLlmModelId.model)
        : null;
    const effectiveLlmModelId = fastOpenAi ? `openai/${fastOpenAi.modelId}` : llmModelId;
    const debugParts = [
      `model=${userModelId}`,
      `transport=${transport}`,
      `order=${attempts.length + 1}`,
      `key=${hasKey ? "yes" : "no"}(${required})`,
      `promptTok=${typeof input.promptTokens === "number" ? input.promptTokens : "unknown"}`,
      `maxIn=${typeof maxIn === "number" ? maxIn : "unknown"}`,
      `estUsd=${typeof estimated === "number" ? estimated.toExponential(2) : "unknown"}`,
    ];

    attempts.push({
      transport,
      userModelId,
      llmModelId: effectiveLlmModelId,
      openrouterProviders: transport === "cli" ? null : input.openrouterProvidersFromEnv,
      forceOpenRouter: openrouter,
      requiredEnv: required,
      ...(fastOpenAi ? { requestOptions: fastOpenAi.options } : {}),
      debug: debugParts.join(" "),
    });
  };

  const anthropicBaseUrl = resolveConfiguredBaseUrl({
    envValue: input.env.ANTHROPIC_BASE_URL,
    configValue: input.config?.anthropic?.baseUrl,
  });
  for (const raw of candidates) {
    const modelId = raw.trim();
    if (!modelId) continue;
    const lower = modelId.toLowerCase();
    if (lower.startsWith("cli/") || lower.startsWith("openrouter/")) {
      if (!input.requiresVideoUnderstanding)
        addAttempt(modelId, lower.startsWith("cli/") ? "cli" : "openrouter");
      continue;
    }
    if (input.requiresVideoUnderstanding && !isVideoUnderstandingCapableModelId(modelId)) continue;
    const nativeModelId = parseModelForRequest(modelId, anthropicBaseUrl).canonical;
    addAttempt(nativeModelId, "native");
    if (!openrouterIndex) continue;
    const fallback = resolveOpenRouterModelIdForNative({
      nativeModelId,
      index: openrouterIndex,
    });
    if (fallback) addAttempt(`openrouter/${fallback}`, "openrouter");
  }

  const seen = new Set<string>();
  const unique: AutoModelAttempt[] = [];
  for (const a of attempts) {
    const key = `${a.transport}:${a.forceOpenRouter ? "or" : "native"}:${a.userModelId}:${a.openrouterProviders?.join(",") ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(a);
  }
  return unique;
}
