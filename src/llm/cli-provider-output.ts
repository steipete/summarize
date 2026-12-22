import type { CliProvider } from "../config.js";
import {
  cachedInputUsage,
  record,
  sumNullable,
  usageWithReportedTotal,
} from "./cli-provider-output/shared.js";
import type { LlmTokenUsage } from "./generate-text.js";
import { toNumber } from "./usage.js";

export {
  extractCodexTurnFailureFromJsonl,
  parseCodexOutputFromJsonl,
  parseCodexUsageFromJsonl,
} from "./cli-provider-output/codex.js";
export { extractGrokError, parseGrokOutput } from "./cli-provider-output/grok.js";
export { parseOpenCodeOutputFromJsonl } from "./cli-provider-output/opencode.js";
export { parsePiOutputFromJsonl } from "./cli-provider-output/pi.js";
export { parseDevinOutputFromAtif } from "./cli-provider-output/devin.js";

const DEDICATED_PROVIDERS = [
  "codex",
  "openclaw",
  "opencode",
  "copilot",
  "agy",
  "pi",
  "devin",
  "grok",
] as const satisfies readonly CliProvider[];
export type JsonCliProvider = Exclude<CliProvider, (typeof DEDICATED_PROVIDERS)[number]>;

const JSON_RESULT_FIELDS = ["result", "response", "output", "message", "text"] as const;

export function isJsonCliProvider(provider: CliProvider): provider is JsonCliProvider {
  return !DEDICATED_PROVIDERS.some((name) => name === provider);
}

function parseJsonFromOutput(output: string): unknown | null {
  const trimmed = output.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      // Try the final JSON object after CLI diagnostics.
    }
  }
  const lastBraceIndex = trimmed.lastIndexOf("\n{");
  if (lastBraceIndex < 0) return null;
  try {
    return JSON.parse(trimmed.slice(lastBraceIndex + 1).trim()) as unknown;
  } catch {
    return null;
  }
}

function parseGeminiUsage(payload: Record<string, unknown>): LlmTokenUsage | null {
  const models = record(record(payload.stats)?.models);
  if (!models) return null;
  let prompt: number | null = null;
  let completion: number | null = null;
  let total: number | null = null;
  for (const entry of Object.values(models)) {
    const tokens = record(record(entry)?.tokens);
    if (!tokens) continue;
    prompt = sumNullable(prompt, toNumber(tokens.prompt));
    completion = sumNullable(completion, toNumber(tokens.candidates));
    total = sumNullable(total, toNumber(tokens.total));
  }
  return usageWithReportedTotal(prompt, completion, total);
}

function extractJsonResultText(payload: Record<string, unknown>): string | null {
  for (const key of JSON_RESULT_FIELDS) {
    const value = payload[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return null;
}

export function parseJsonProviderOutput(args: { provider: JsonCliProvider; stdout: string }): {
  text: string;
  usage: LlmTokenUsage | null;
  costUsd: number | null;
} {
  const trimmed = args.stdout.trim();
  if (!trimmed) throw new Error("CLI returned empty output");
  const parsed = parseJsonFromOutput(trimmed);
  const payload = record(
    Array.isArray(parsed) ? parsed.find((item) => record(item)?.type === "result") : parsed,
  );
  const text = payload && extractJsonResultText(payload);
  if (!payload || !text) return { text: trimmed, usage: null, costUsd: null };
  return {
    text,
    usage:
      args.provider === "claude"
        ? cachedInputUsage(payload.usage, "claude")
        : args.provider === "gemini"
          ? parseGeminiUsage(payload)
          : null,
    costUsd: args.provider === "claude" ? toNumber(payload.total_cost_usd) : null,
  };
}
