import type { LlmTokenUsage } from "../generate-text.js";
import { tokenUsage, toNumber } from "../usage.js";
import { jsonLineEvents, record, sumNullable } from "./shared.js";

function parseOpenCodeTokens(payload: Record<string, unknown>): LlmTokenUsage | null {
  const tokens = record(payload.tokens);
  if (!tokens) return null;
  return tokenUsage(
    toNumber(tokens.input),
    toNumber(tokens.output),
    toNumber(tokens.total) ?? undefined,
  );
}

function extractOpenCodeErrorMessage(payload: Record<string, unknown>): string | null {
  const error = record(payload.error);
  for (const value of [payload.error, record(error?.data)?.message, error?.message, error?.name]) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

export function parseOpenCodeOutputFromJsonl(output: string): {
  text: string;
  usage: LlmTokenUsage | null;
  costUsd: number | null;
} {
  const trimmed = output.trim();
  if (!trimmed) throw new Error("CLI returned empty output");
  const textParts: string[] = [];
  const errorMessages: string[] = [];
  let promptTokens: number | null = null;
  let completionTokens: number | null = null;
  let totalTokens: number | null = null;
  let costUsd: number | null = null;
  let sawStructuredEvent = false;
  for (const parsed of jsonLineEvents(trimmed)) {
    sawStructuredEvent = true;
    const part = record(parsed.part);
    if (parsed.type === "text") {
      const text = part?.text;
      if (typeof text === "string" && text.length > 0) textParts.push(text);
    } else if (parsed.type === "step_finish") {
      if (!part) continue;
      const usage = parseOpenCodeTokens(part);
      if (usage) {
        promptTokens = sumNullable(promptTokens, usage.promptTokens);
        completionTokens = sumNullable(completionTokens, usage.completionTokens);
        totalTokens = sumNullable(totalTokens, usage.totalTokens);
      }
      costUsd = sumNullable(costUsd, toNumber(part.cost));
    } else if (parsed.type === "error") {
      const message = extractOpenCodeErrorMessage(parsed);
      if (message) errorMessages.push(message);
    }
  }
  const text = textParts.join("").trim();
  const usage = tokenUsage(promptTokens, completionTokens, totalTokens);
  if (text) return { text, usage, costUsd };
  if (errorMessages.length > 0) throw new Error(errorMessages.join("\n"));
  if (sawStructuredEvent) throw new Error("CLI returned empty output");
  return { text: trimmed, usage: null, costUsd: null };
}
