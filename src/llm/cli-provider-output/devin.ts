import type { LlmTokenUsage } from "../generate-text.js";
import { tokenUsage, toNumber } from "../usage.js";
import { record } from "./shared.js";

function parseDevinUsage(metrics: unknown): LlmTokenUsage | null {
  const usage = record(metrics);
  if (!usage) return null;
  // total_prompt_tokens is inclusive of the cached-prefix tokens reported
  // separately in total_cached_tokens (verified against ATIF-v1.7 exports).
  return tokenUsage(toNumber(usage.total_prompt_tokens), toNumber(usage.total_completion_tokens));
}

// Fresh profiles can print onboarding text, so read the final agent step from ATIF.
export function parseDevinOutputFromAtif(raw: string): {
  text: string;
  usage: LlmTokenUsage | null;
  costUsd: number | null;
} {
  const parsed = record(JSON.parse(raw));
  const steps = parsed?.steps;
  let text = "";
  if (Array.isArray(steps)) {
    for (const entry of steps) {
      const step = record(entry);
      if (step?.source !== "agent") continue;
      // ATIF v1.6+ also permits message: ContentPart[] — join text parts.
      if (typeof step.message === "string" && step.message.trim().length > 0) {
        text = step.message.trim();
      } else if (Array.isArray(step.message)) {
        const joined = step.message
          .map((part) => {
            if (!part || typeof part !== "object") return "";
            const candidate = (part as { text?: unknown }).text;
            return typeof candidate === "string" ? candidate : "";
          })
          .join("")
          .trim();
        if (joined) text = joined;
      }
    }
  }
  return {
    text,
    usage: parseDevinUsage(parsed?.final_metrics),
    costUsd: null,
  };
}
