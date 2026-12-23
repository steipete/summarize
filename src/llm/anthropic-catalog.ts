import type { Api, Model } from "@earendil-works/pi-ai";
import { findCurrentAnthropicModel, bedrockClaudeProfile } from "@steipete/summarize-core/runtime";
import type { OpenAiReasoningEffort } from "./model-options.js";

export function validateAnthropicEffort(
  modelId: string,
  effort?: OpenAiReasoningEffort,
  transport: "messages" | "chat" = "messages",
) {
  const model = findCurrentAnthropicModel(modelId);
  if (
    effort === "none" &&
    (model?.thinking === "adaptive" ||
      (transport === "chat" && model?.thinking === "between_tools"))
  ) {
    throw new Error(
      `${model.name} requires adaptive thinking; use --thinking low instead of none.`,
    );
  }
}

export function usesLongHaikuPricing(modelId: string, promptTokens: number) {
  return promptTokens > 100_000 && findCurrentAnthropicModel(modelId)?.id === "claude-haiku-5-5";
}

export function getCurrentAnthropicModel(modelId: string, promptTokens = 0): Model<Api> | null {
  const entry = findCurrentAnthropicModel(modelId);
  if (!entry) return null;
  const tier = usesLongHaikuPricing(entry.id, promptTokens) ? 5 : 1;
  const region = bedrockClaudeProfile(modelId);
  const multiplier =
    region && !["global", "unprefixed", "us-gov"].includes(region) ? tier * 1.1 : tier;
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
      input: entry.input * multiplier,
      output: entry.output * multiplier,
      cacheRead: entry.cacheRead * multiplier,
      cacheWrite: entry.input * multiplier * 1.25,
    },
    compat: { forceAdaptiveThinking: true },
  };
}
