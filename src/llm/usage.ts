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
  return tokenUsage(toNumber(usage?.input_tokens), toNumber(usage?.output_tokens));
}

export function normalizeOpenAiUsage(raw: unknown): LlmTokenUsage | null {
  const usage = usageRecord(raw);
  return tokenUsage(
    toNumber(usage?.input_tokens ?? usage?.prompt_tokens),
    toNumber(usage?.output_tokens ?? usage?.completion_tokens),
    toNumber(usage?.total_tokens) ?? undefined,
  );
}

export function normalizeGoogleUsage(raw: unknown): LlmTokenUsage | null {
  const usage = usageRecord(raw);
  return tokenUsage(
    toNumber(usage?.promptTokenCount),
    toNumber(usage?.candidatesTokenCount),
    toNumber(usage?.totalTokenCount) ?? undefined,
  );
}
