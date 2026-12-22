import type { LlmTokenUsage } from "../generate-text.js";
import { tokenUsage, toNumber } from "../usage.js";
import { jsonLineEvents, record } from "./shared.js";

function extractPiTextContent(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .filter(
      (block): block is { type: string; text: string } =>
        block && typeof block === "object" && (block as Record<string, unknown>).type === "text",
    )
    .map((block) => block.text)
    .filter((text) => typeof text === "string" && text.trim().length > 0)
    .join("")
    .trim();
}

export function parsePiOutputFromJsonl(output: string): {
  text: string;
  usage: LlmTokenUsage | null;
  costUsd: number | null;
} {
  const trimmed = output.trim();
  if (!trimmed) throw new Error("CLI returned empty output");
  const textDeltaParts: string[] = [];
  let fullText: string | null = null;
  let usage: LlmTokenUsage | null = null;
  let costUsd: number | null = null;
  let sawStructuredEvent = false;
  const errorMessages: string[] = [];
  const plainLines: string[] = [];
  for (const parsed of jsonLineEvents(trimmed, plainLines)) {
    sawStructuredEvent = true;
    if (parsed.type === "message_update") {
      const event = record(parsed.assistantMessageEvent);
      if (
        event?.type === "text_delta" &&
        typeof event.delta === "string" &&
        event.delta.length > 0
      ) {
        textDeltaParts.push(event.delta);
      }
      continue;
    }
    if (parsed.type !== "message_end" && parsed.type !== "turn_end") continue;
    const message = record(parsed.message);
    if (!message || message.role !== "assistant") continue;
    if (typeof message.errorMessage === "string" && message.errorMessage.trim().length > 0) {
      const error = message.errorMessage.trim();
      if (!errorMessages.includes(error)) errorMessages.push(error);
    }
    const extracted = extractPiTextContent(message.content);
    if (extracted) fullText = extracted;
    const metrics = record(message.usage);
    if (metrics) {
      usage =
        tokenUsage(
          toNumber(metrics.input),
          toNumber(metrics.output),
          toNumber(metrics.totalTokens),
        ) ?? usage;
      costUsd = toNumber(record(metrics.cost)?.total) ?? costUsd;
    }
  }
  const text = fullText ?? textDeltaParts.join("").trim();
  if (text) return { text, usage, costUsd };
  if (errorMessages.length > 0) throw new Error(errorMessages.join("\n"));
  if (sawStructuredEvent && plainLines.length > 0) throw new Error(plainLines.join("\n"));
  if (sawStructuredEvent) throw new Error("CLI returned empty output");
  return { text: trimmed, usage: null, costUsd: null };
}
