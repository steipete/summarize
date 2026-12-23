import { findCurrentAnthropicModel } from "@steipete/summarize-core/runtime";
import type { LlmTokenUsage } from "./types.js";

export function toNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function tokenUsage(
  promptTokens: number | null,
  completionTokens: number | null,
  totalTokens = promptTokens !== null && completionTokens !== null
    ? promptTokens + completionTokens
    : null,
): LlmTokenUsage | null {
  if (promptTokens === null && completionTokens === null && totalTokens === null) return null;
  return { promptTokens, completionTokens, totalTokens };
}

function usageRecord(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
}

export function normalizeTokenUsage(raw: unknown): LlmTokenUsage | null {
  const usage = usageRecord(raw);
  // SDK token counts keep a missing total unknown.
  return tokenUsage(toNumber(usage?.input), toNumber(usage?.output), toNumber(usage?.totalTokens));
}

export function normalizeAnthropicUsage(raw: unknown): LlmTokenUsage | null {
  const usage = usageRecord(raw);
  const input = toNumber(usage?.input_tokens ?? usage?.input);
  const output = toNumber(usage?.output_tokens ?? usage?.output);
  const read = toNumber(usage?.cache_read_input_tokens ?? usage?.cacheRead) ?? 0;
  const write = toNumber(usage?.cache_creation_input_tokens ?? usage?.cacheWrite) ?? 0;
  const write1h =
    toNumber(
      usageRecord(usage?.cache_creation)?.ephemeral_1h_input_tokens ?? usage?.cacheWrite1h,
    ) ?? 0;
  const result = tokenUsage(input === null ? null : input + read + write, output);
  if (result && (read || write)) result.cache = { read, write, write1h };
  return result;
}

export function normalizeOpenAiUsage(raw: unknown, modelId?: string): LlmTokenUsage | null {
  const usage = usageRecord(raw);
  const result = tokenUsage(
    toNumber(usage?.input_tokens ?? usage?.prompt_tokens),
    toNumber(usage?.output_tokens ?? usage?.completion_tokens),
    toNumber(usage?.total_tokens) ?? undefined,
  );
  if (result && modelId && findCurrentAnthropicModel(modelId)) {
    // For BYOK the router fee alone can be zero while the provider bills for inference.
    const cost = toNumber(usage?.cost);
    const upstream =
      usage?.is_byok === true
        ? toNumber(usageRecord(usage.cost_details)?.upstream_inference_cost)
        : 0;
    if (cost !== null && cost >= 0 && upstream !== null && upstream >= 0)
      result.reportedCostUsd = cost + upstream;
    // Chat Completions already counts cache reads and writes in prompt_tokens.
    const details = usageRecord(usage?.prompt_tokens_details ?? usage?.input_tokens_details);
    const read = toNumber(details?.cached_tokens) ?? 0;
    const write = toNumber(details?.cache_write_tokens) ?? 0;
    if (read || write) result.cache = { read, write, write1h: 0 };
  }
  return result;
}

export function normalizeGoogleUsage(raw: unknown): LlmTokenUsage | null {
  const usage = usageRecord(raw);
  return tokenUsage(
    toNumber(usage?.promptTokenCount),
    toNumber(usage?.candidatesTokenCount),
    toNumber(usage?.totalTokenCount) ?? undefined,
  );
}
