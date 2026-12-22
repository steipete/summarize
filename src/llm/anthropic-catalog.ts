import type { Api, Model } from "@earendil-works/pi-ai";
import { findCurrentAnthropicModel } from "@steipete/summarize-core/runtime";

export function getCurrentAnthropicModel(modelId: string): Model<Api> | null {
  const entry = findCurrentAnthropicModel(modelId);
  if (!entry) return null;
  return {
    id: modelId,
    name: entry.name,
    provider: "anthropic",
    api: "anthropic-messages",
    baseUrl: "https://api.anthropic.com",
    reasoning: true,
    thinkingLevelMap: { low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" },
    input: ["text", "image"],
    contextWindow: 1_000_000,
    maxTokens: 128_000,
    cost: {
      input: entry.input,
      output: entry.output,
      cacheRead: entry.input * 0.1,
      cacheWrite: entry.input * 1.25,
    },
    compat: { forceAdaptiveThinking: true },
  };
}
