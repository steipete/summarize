import { findCurrentAnthropicModel } from "@steipete/summarize-core/runtime";
import { validateAnthropicEffort } from "../../anthropic-catalog.js";
import { toOpenAiServiceTierParam, type ModelRequestOptions } from "../../model-options.js";
import { findOpenAiGpt6Entry } from "../../openai-catalog.js";
import type { OpenAiStructuredOutput } from "./types.js";

function stripOpenAiProviderPrefix(modelId: string): string {
  return modelId.trim().replace(/^openai\//i, "");
}

export function isOpenAiGpt6ModelId(modelId: string): boolean {
  return findOpenAiGpt6Entry(stripOpenAiProviderPrefix(modelId)) !== undefined;
}

export function openAiGpt6RequiresReasoning(modelId: string): boolean {
  return findOpenAiGpt6Entry(stripOpenAiProviderPrefix(modelId))?.requiresReasoning ?? false;
}

export function validateOpenAiRequestOptions(
  provider: string,
  modelId: string,
  options: ModelRequestOptions | undefined,
): void {
  if (provider !== "openai") return;
  if (modelId.startsWith("anthropic/") && findCurrentAnthropicModel(modelId)) {
    validateAnthropicEffort(modelId, options?.reasoningEffort);
    return;
  }
  const entry = findOpenAiGpt6Entry(stripOpenAiProviderPrefix(modelId));
  if (entry?.id === "gpt-6.3-astra") {
    if (options?.reasoningEffort?.trim().toLowerCase() === "pro") {
      throw new Error(`${entry.name} does not support Pro mode. Use --thinking max instead.`);
    }
    const tier = options?.serviceTier?.trim().toLowerCase();
    if (tier === "ultrafast" || tier === "pro" || tier === "flex") {
      throw new Error(
        `${entry.name} does not support ${tier}. Use the default or fast service tier.`,
      );
    }
  }
  if (options?.reasoningEffort === "max" && !entry) {
    throw new Error(
      `--thinking max is supported only for GPT-6 models in the built-in catalog; received ${modelId}.`,
    );
  }
  if (options?.reasoningEffort !== "none" || !entry?.requiresReasoning) return;
  throw new Error(
    `${entry.name} requires reasoning: --thinking none is unsupported. Use low, medium, high, xhigh, or max, or choose GPT-6 Sol/Luna.`,
  );
}

export function isOpenAiResponsesTextModelId(modelId: string): boolean {
  const normalized = stripOpenAiProviderPrefix(modelId).toLowerCase();
  return (
    (normalized.startsWith("gpt-5") && normalized !== "gpt-5-chat") ||
    isOpenAiGpt6ModelId(normalized)
  );
}

export function buildOpenAiResponsesRequestOptions(
  requestOptions: ModelRequestOptions | undefined,
  structuredOutput?: OpenAiStructuredOutput,
): Record<string, unknown> {
  const serviceTier = toOpenAiServiceTierParam(requestOptions?.serviceTier);
  const text = {
    ...(requestOptions?.textVerbosity ? { verbosity: requestOptions.textVerbosity } : {}),
    ...(structuredOutput
      ? {
          format: {
            type: "json_schema",
            name: structuredOutput.name,
            strict: true,
            schema: structuredOutput.schema,
          },
        }
      : {}),
  };
  return {
    ...(serviceTier ? { service_tier: serviceTier } : {}),
    ...(requestOptions?.reasoningEffort
      ? { reasoning: { effort: requestOptions.reasoningEffort } }
      : {}),
    ...(Object.keys(text).length > 0 ? { text } : {}),
  };
}

export function buildOpenAiChatRequestOptions(
  requestOptions: ModelRequestOptions | undefined,
): Record<string, unknown> {
  if (!requestOptions) return {};
  const serviceTier = toOpenAiServiceTierParam(requestOptions.serviceTier);
  return {
    ...(serviceTier ? { service_tier: serviceTier } : {}),
    ...(requestOptions.reasoningEffort ? { reasoning_effort: requestOptions.reasoningEffort } : {}),
    ...(requestOptions.textVerbosity ? { verbosity: requestOptions.textVerbosity } : {}),
  };
}
