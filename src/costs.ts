import type { LlmProvider as BaseLlmProvider } from "./llm/model-id.js";
import type { LlmTokenUsage } from "./llm/types.js";

export type LlmProvider = BaseLlmProvider | "cli";

export type LlmCall = {
  provider: LlmProvider;
  model: string;
  usage: LlmTokenUsage | null;
  costUsd?: number | null;
  purpose: "summary" | "markdown" | "speaker-identification";
};

type ModelMetrics = LlmTokenUsage & { provider: LlmProvider; model: string; calls: number };

export type RunMetricsReport = {
  llm: ModelMetrics[];
  services: {
    firecrawl: { requests: number };
    apify: { requests: number };
  };
};

function addUsage(totals: LlmTokenUsage, usage: LlmTokenUsage) {
  for (const key of ["promptTokens", "completionTokens", "totalTokens"] as const) {
    const value = usage[key];
    if (typeof value === "number" && Number.isFinite(value))
      totals[key] = (totals[key] ?? 0) + value;
  }
}

export function sumTokenUsage(rows: readonly LlmTokenUsage[]): LlmTokenUsage {
  const totals = { promptTokens: null, completionTokens: null, totalTokens: null };
  for (const row of rows) addUsage(totals, row);
  return totals;
}

export function buildRunMetricsReport({
  llmCalls,
  firecrawlRequests,
  apifyRequests,
}: {
  llmCalls: LlmCall[];
  firecrawlRequests: number;
  apifyRequests: number;
}): RunMetricsReport {
  const byModel = new Map<string, ModelMetrics>();
  for (const { provider, model, usage } of llmCalls) {
    const key = `${provider}:${model}`;
    let row = byModel.get(key);
    if (!row) {
      row = {
        provider,
        model,
        calls: 0,
        promptTokens: null,
        completionTokens: null,
        totalTokens: null,
      };
      byModel.set(key, row);
    }
    row.calls++;
    if (usage) addUsage(row, usage);
  }
  return {
    llm: [...byModel.values()],
    services: {
      firecrawl: { requests: firecrawlRequests },
      apify: { requests: apifyRequests },
    },
  };
}
