import type { CliProvider, SummarizeConfig } from "./config.js";
import { DEFAULT_AUTO_CLI_ORDER, DEFAULT_CLI_MODELS } from "./llm/provider-capabilities.js";

export type ResolvedCliAutoFallbackConfig = {
  enabled: boolean;
  onlyWhenNoApiKeys: boolean;
  order: CliProvider[];
};

export function resolveCliAutoFallbackConfig(
  config: SummarizeConfig | null,
): ResolvedCliAutoFallbackConfig {
  const raw = config?.cli?.autoFallback ?? config?.cli?.magicAuto;
  const order =
    Array.isArray(raw?.order) && raw.order.length > 0 ? raw.order : DEFAULT_AUTO_CLI_ORDER;
  return {
    enabled: typeof raw?.enabled === "boolean" ? raw.enabled : true,
    onlyWhenNoApiKeys: typeof raw?.onlyWhenNoApiKeys === "boolean" ? raw.onlyWhenNoApiKeys : true,
    order: [...new Set(order)],
  };
}

function hasAnyApiKeysConfigured(env: Record<string, string | undefined>): boolean {
  const has = (value: string | undefined) => typeof value === "string" && value.trim().length > 0;
  return Boolean(
    has(env.OPENAI_API_KEY) ||
    has(env.GEMINI_API_KEY) ||
    has(env.GOOGLE_GENERATIVE_AI_API_KEY) ||
    has(env.GOOGLE_API_KEY) ||
    has(env.ANTHROPIC_API_KEY) ||
    has(env.XAI_API_KEY) ||
    has(env.OPENROUTER_API_KEY) ||
    has(env.Z_AI_API_KEY) ||
    has(env.ZAI_API_KEY),
  );
}

function prioritizeCliProvider(
  providers: CliProvider[],
  preferred: CliProvider | null | undefined,
): CliProvider[] {
  if (!preferred) return providers;
  const idx = providers.indexOf(preferred);
  if (idx <= 0) return providers;
  return [preferred, ...providers.slice(0, idx), ...providers.slice(idx + 1)];
}

export function prependCliCandidates({
  candidates,
  config,
  env,
  isImplicitAutoSelection,
  allowAutoCliFallback,
  lastSuccessfulCliProvider,
}: {
  candidates: string[];
  config: SummarizeConfig | null;
  env: Record<string, string | undefined>;
  isImplicitAutoSelection: boolean;
  allowAutoCliFallback: boolean;
  lastSuccessfulCliProvider: CliProvider | null;
}): string[] {
  const cli = config?.cli;
  const autoFallback = resolveCliAutoFallbackConfig(config);
  let order = cli?.enabled;
  if (!Array.isArray(order)) {
    if (!autoFallback.enabled || !(isImplicitAutoSelection || allowAutoCliFallback))
      return candidates;
    if (autoFallback.onlyWhenNoApiKeys && hasAnyApiKeysConfigured(env)) return candidates;
    order = autoFallback.order;
  }
  if (!order.length) return candidates;

  const providers = prioritizeCliProvider(order, lastSuccessfulCliProvider);
  const cliCandidates = [...new Set(providers)].map((provider) => {
    const model = cli?.[provider]?.model?.trim() || DEFAULT_CLI_MODELS[provider];
    return model ? `cli/${provider}/${model}` : `cli/${provider}`;
  });
  return [...cliCandidates, ...candidates];
}
