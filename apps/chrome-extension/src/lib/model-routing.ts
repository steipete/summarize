import { resolveDirectProviderForModel } from "./direct-provider";
import type { Settings } from "./settings";

export const GEMINI_NANO_MODEL = "browser/gemini-nano";

export type SummaryExecution = "browser" | "direct" | "daemon";
export type CapabilityExecution = "direct" | "daemon" | "unavailable";

export function isGeminiNanoModel(model: string): boolean {
  const normalized = model.trim().toLowerCase();
  return (
    normalized === GEMINI_NANO_MODEL ||
    normalized === "chrome/gemini-nano" ||
    normalized === "gemini-nano"
  );
}

type ModelSettings = Pick<Settings, "model" | "provider" | "providerApiKeys">;
type RoutingSettings = ModelSettings & Pick<Settings, "summaryRuntime">;

export function hasDirectProviderCredentials(settings: ModelSettings): boolean {
  const provider = resolveDirectProviderForModel(settings.model, settings.provider);
  if (provider === "ollama") return true;
  return Boolean(settings.providerApiKeys[provider]?.trim());
}

export function resolveSummaryExecution(settings: RoutingSettings): SummaryExecution {
  if (isGeminiNanoModel(settings.model)) return "browser";
  if (settings.summaryRuntime === "daemon") return "daemon";
  if (settings.model.trim().toLowerCase() === "auto" && !hasDirectProviderCredentials(settings)) {
    return "browser";
  }
  return "direct";
}

export function resolveCapabilityExecution(settings: RoutingSettings): CapabilityExecution {
  if (settings.summaryRuntime === "daemon") return "daemon";
  return hasDirectProviderCredentials(settings) ? "direct" : "unavailable";
}

export function resolveCapabilityModel(model: string): string {
  return isGeminiNanoModel(model) ? "auto" : model;
}
