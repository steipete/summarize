import type { LlmTokenUsage } from "../generate-text.js";
import { tokenUsage, toNumber } from "../usage.js";
import { jsonLineEvents, record } from "./shared.js";

export const parseCodexUsageFromJsonl = (
  output: string,
): { usage: LlmTokenUsage | null; costUsd: number | null } => {
  let usage: LlmTokenUsage | null = null;
  let costUsd: number | null = null;
  for (const parsed of jsonLineEvents(output)) {
    for (const raw of [
      parsed.usage,
      record(parsed.response)?.usage,
      record(parsed.metrics)?.usage,
    ]) {
      const candidate = record(raw);
      if (!candidate) continue;
      usage =
        tokenUsage(
          toNumber(candidate.input_tokens) ??
            toNumber(candidate.prompt_tokens) ??
            toNumber(candidate.inputTokens),
          toNumber(candidate.output_tokens) ??
            toNumber(candidate.completion_tokens) ??
            toNumber(candidate.outputTokens),
          toNumber(candidate.total_tokens) ?? toNumber(candidate.totalTokens) ?? undefined,
        ) ?? usage;
    }
    costUsd ??= toNumber(parsed.cost_usd) ?? toNumber(record(parsed.usage)?.cost_usd);
  }
  return { usage, costUsd };
};

function extractCodexTextFromContentBlocks(blocks: unknown): string | null {
  if (!Array.isArray(blocks)) return null;
  const text = blocks
    .flatMap((block) => {
      const item = record(block);
      if (typeof item?.text === "string" && item.text.trim()) return [item.text];
      if (!Array.isArray(item?.content)) return [];
      return item.content
        .map((part) => record(part)?.text)
        .filter((part): part is string => typeof part === "string" && part.trim().length > 0);
    })
    .join("");
  return text.trim().length > 0 ? text.trim() : null;
}

function extractCodexTextEvent(parsed: Record<string, unknown>): {
  deltaText: string | null;
  fullText: string | null;
} {
  const type = typeof parsed.type === "string" ? parsed.type : "";
  if (type === "response.output_text.delta" && typeof parsed.delta === "string") {
    return { deltaText: parsed.delta, fullText: null };
  }
  if (type === "response.output_text.done") {
    const text =
      typeof parsed.text === "string"
        ? parsed.text
        : typeof parsed.delta === "string"
          ? parsed.delta
          : null;
    return { deltaText: null, fullText: text };
  }
  if (typeof parsed.output_text === "string" && parsed.output_text.trim().length > 0) {
    return { deltaText: null, fullText: parsed.output_text.trim() };
  }
  const response = record(parsed.response);
  if (response) {
    if (typeof response.output_text === "string" && response.output_text.trim()) {
      return { deltaText: null, fullText: response.output_text.trim() };
    }
    const output = extractCodexTextFromContentBlocks(response.output);
    if (output) return { deltaText: null, fullText: output };
  }
  for (const key of ["message", "item"] as const) {
    const value = parsed[key];
    if (!value || typeof value !== "object") continue;
    const output = extractCodexTextFromContentBlocks([value]);
    if (output) return { deltaText: null, fullText: output };
  }
  return { deltaText: null, fullText: null };
}

export function parseCodexOutputFromJsonl(output: string): {
  text: string | null;
  sawStructuredEvent: boolean;
} {
  const deltaParts: string[] = [];
  let fullText: string | null = null;
  let sawStructuredEvent = false;
  for (const parsed of jsonLineEvents(output)) {
    sawStructuredEvent = true;
    const event = extractCodexTextEvent(parsed);
    if (typeof event.deltaText === "string" && event.deltaText.length > 0) {
      deltaParts.push(event.deltaText);
    } else if (!fullText && typeof event.fullText === "string" && event.fullText.length > 0) {
      fullText = event.fullText;
    }
  }
  const deltaText = deltaParts.join("").trim();
  return { text: deltaText || fullText, sawStructuredEvent };
}

// `turn.failed` carries Codex's terminal reason for a failed turn: the turn error,
// else the last critical stream error. Top-level `error` events can be transient
// retry notices and item-level errors are non-fatal, so neither is reported here.
export function extractCodexTurnFailureFromJsonl(output: string): string | null {
  let reason: string | null = null;
  for (const parsed of jsonLineEvents(output)) {
    if (parsed.type !== "turn.failed") continue;
    const message = record(parsed.error)?.message;
    if (typeof message === "string" && message.trim()) reason = message.trim();
  }
  return reason;
}
