import type { LlmTokenUsage } from "../types.js";

export function* jsonLineEvents(output: string, plainLines?: string[]) {
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (!line.startsWith("{")) {
      plainLines?.push(line);
      continue;
    }
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(line);
    } catch {
      // CLI diagnostics can interrupt the JSONL stream.
      continue;
    }
    yield event;
  }
}

export function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

export function toNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function sumNullable(current: number | null, next: number | null): number | null {
  if (current === null) return next;
  return next === null ? current : current + next;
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

export function usageWithReportedTotal(
  prompt: number | null,
  completion: number | null,
  total: number | null,
) {
  // A zero reported total is a placeholder, but still signals a usage record.
  if (total === null || total > 0) return tokenUsage(prompt, completion, total ?? undefined);
  return (
    tokenUsage(prompt, completion) ?? {
      promptTokens: null,
      completionTokens: null,
      totalTokens: null,
    }
  );
}

export function cachedInputUsage(raw: unknown, provider: "claude" | "grok") {
  const usage = record(raw);
  if (!usage) return null;
  const input = toNumber(usage.input_tokens);
  const prompt =
    input === null
      ? null
      : input +
        (toNumber(usage.cache_creation_input_tokens) ?? 0) +
        (toNumber(usage.cache_read_input_tokens) ?? 0);
  const output = toNumber(usage.output_tokens);
  const total = provider === "grok" ? toNumber(usage.total_tokens) : null;
  return usageWithReportedTotal(prompt, output, total);
}
