import {
  fetchWithDnsPinnedAddresses,
  isNativeOrBoundGlobalFetch,
  markFetchAsDnsPinned,
  resolveDnsPinnedFetch,
  supportsDnsPinnedFetch,
} from "@steipete/summarize-core/content";
import { normalizeTokenUsage, tallyCosts } from "tokentally";
import { fetch as undiciFetch } from "undici";
import { type LlmCall, type RunMetricsReport, buildRunMetricsReport } from "../costs.js";
import {
  loadCachedLiteLlmCatalog,
  loadLiteLlmCatalog,
  resolveLiteLlmMaxInputTokensForModelId,
  resolveLiteLlmMaxOutputTokensForModelId,
  resolveLiteLlmPricingForModelId,
} from "../pricing/litellm.js";

export type RunMetrics = {
  llmCalls: LlmCall[];
  trackedFetch: typeof fetch;
  buildReport: () => Promise<RunMetricsReport>;
  estimateCostUsd: () => Promise<number | null>;
  getLiteLlmCatalog: () => Promise<Awaited<ReturnType<typeof loadLiteLlmCatalog>>["catalog"]>;
  resolveMaxOutputTokensForCall: (modelId: string) => Promise<number | null>;
  resolveMaxInputTokensForCall: (modelId: string) => Promise<number | null>;
  setTranscriptionCost: (costUsd: number | null) => void;
};

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function createRunMetrics({
  env,
  fetchImpl,
  maxOutputTokensArg,
}: {
  env: Record<string, string | undefined>;
  fetchImpl: typeof fetch;
  maxOutputTokensArg: number | null;
}): RunMetrics {
  const llmCalls: LlmCall[] = [];
  let firecrawlRequests = 0;
  let apifyRequests = 0;
  let transcriptionCost: number | null = null;

  let liteLlmCatalogPromise: ReturnType<typeof loadLiteLlmCatalog> | null = null;
  let cachedLiteLlmCatalogPromise: ReturnType<typeof loadCachedLiteLlmCatalog> | null = null;
  const getLiteLlmCatalog = async () => {
    if (!liteLlmCatalogPromise) {
      liteLlmCatalogPromise = loadLiteLlmCatalog({
        env,
        fetchImpl: globalThis.fetch.bind(globalThis),
      });
    }
    const result = await liteLlmCatalogPromise;
    return result.catalog;
  };
  const getCachedLiteLlmCatalog = () =>
    (cachedLiteLlmCatalogPromise ??= loadCachedLiteLlmCatalog({ env }));

  const resolveMaxOutputTokensForCall = async (modelId: string): Promise<number | null> => {
    if (typeof maxOutputTokensArg !== "number") return null;
    const catalog = (await getCachedLiteLlmCatalog()) ?? {};
    const limit = resolveLiteLlmMaxOutputTokensForModelId(catalog, modelId);
    return isFiniteNumber(limit) && limit > 0
      ? Math.min(maxOutputTokensArg, limit)
      : maxOutputTokensArg;
  };

  const resolveMaxInputTokensForCall = async (modelId: string): Promise<number | null> => {
    const catalog = (await getCachedLiteLlmCatalog()) ?? {};
    const limit = resolveLiteLlmMaxInputTokensForModelId(catalog, modelId);
    return isFiniteNumber(limit) && limit > 0 ? limit : null;
  };

  const estimateCostUsd = async (): Promise<number | null> => {
    let explicitTotal = 0;
    const calls = [];
    for (const { model, usage, costUsd } of llmCalls) {
      const reported = costUsd ?? usage?.reportedCostUsd;
      if (isFiniteNumber(reported)) {
        explicitTotal += reported;
        continue;
      }
      if (!isFiniteNumber(usage?.promptTokens) || !isFiniteNumber(usage.completionTokens))
        return null;
      const cache = usage.cache;
      calls.push({
        model,
        write1h: cache?.write1h ?? 0,
        usage: normalizeTokenUsage({
          inputTokens: usage.promptTokens,
          ...(cache
            ? {
                uncachedInputTokens: usage.promptTokens - cache.read - cache.write,
                cachedInputTokens: cache.read,
                cacheCreationInputTokens: cache.write - cache.write1h,
              }
            : {}),
          outputTokens: usage.completionTokens,
          totalTokens: usage.totalTokens ?? undefined,
        }),
      });
    }

    const extraTotal = transcriptionCost ?? 0;
    if (calls.length === 0) {
      return llmCalls.length || transcriptionCost !== null ? explicitTotal + extraTotal : null;
    }

    const catalog = (await getCachedLiteLlmCatalog()) ?? {};
    let catalogTotal = 0;
    // Long-context pricing depends on the input size of each individual request.
    for (const call of calls) {
      const pricing = resolveLiteLlmPricingForModelId(catalog, call.model, call.usage?.inputTokens);
      if (!pricing) return null;
      const result = await tallyCosts({
        calls: [call],
        resolvePricing: () => pricing,
      });
      if (Object.values(result.byModel).some((row) => row.cost === null)) return null;
      if (result.total?.totalUsd == null) return null;
      // TokenTally has one cache creation rate. Anthropic bills 1h writes separately at 2x.
      catalogTotal +=
        result.total.totalUsd +
        call.write1h * (pricing.cacheCreation1hUsdPerToken ?? 2 * pricing.inputUsdPerToken);
    }
    return catalogTotal + explicitTotal + extraTotal;
  };

  const buildReport = async () => {
    return buildRunMetricsReport({ llmCalls, firecrawlRequests, apifyRequests });
  };

  const recordFetch = (input: RequestInfo | URL): void => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    let hostname: string | null = null;
    try {
      hostname = new URL(url).hostname.toLowerCase();
    } catch {
      hostname = null;
    }
    if (hostname === "api.firecrawl.dev") {
      firecrawlRequests += 1;
    } else if (hostname === "api.apify.com") {
      apifyRequests += 1;
    }
  };
  const fetchAndTrack = async (
    targetFetch: typeof fetch,
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    recordFetch(input);
    return await targetFetch(input as RequestInfo, init);
  };
  const trackedFetch: typeof fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    return await fetchAndTrack(fetchImpl, input, init);
  };
  const isBunRuntime = typeof (process.versions as { bun?: string }).bun === "string";
  const isNativeFetch = isNativeOrBoundGlobalFetch(fetchImpl);
  const pinnedFetchImpl =
    resolveDnsPinnedFetch(fetchImpl) ??
    (isNativeFetch
      ? isBunRuntime
        ? fetchWithDnsPinnedAddresses
        : (undiciFetch as unknown as typeof fetch)
      : null);
  if ((isNativeFetch || supportsDnsPinnedFetch(fetchImpl)) && pinnedFetchImpl) {
    const trackedPinnedFetch: typeof fetch = async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      return await fetchAndTrack(pinnedFetchImpl, input, init);
    };
    markFetchAsDnsPinned(trackedFetch, trackedPinnedFetch);
  }

  return {
    llmCalls,
    trackedFetch,
    buildReport,
    estimateCostUsd,
    getLiteLlmCatalog,
    resolveMaxOutputTokensForCall,
    resolveMaxInputTokensForCall,
    setTranscriptionCost(costUsd) {
      transcriptionCost = isFiniteNumber(costUsd) ? costUsd : null;
    },
  };
}
