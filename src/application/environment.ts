import type { CliProvider, SummarizeConfig } from "../config.js";
import { isCliDisabled, resolveCliBinary } from "../llm/cli.js";
import { CLI_PROVIDERS } from "../llm/provider-registry.js";
import { resolveExecutableInPath } from "../shared/executable.js";

export { resolveExecutableInPath };

export function resolveCliExecutable(
  provider: CliProvider,
  env: Record<string, string | undefined>,
  config: SummarizeConfig | null,
): string | null {
  if (isCliDisabled(provider, config?.cli)) return null;
  return resolveExecutableInPath(resolveCliBinary(provider, config?.cli, env), env);
}

export function resolveCliAvailability({
  env,
  config,
}: {
  env: Record<string, string | undefined>;
  config: SummarizeConfig | null;
}): Partial<Record<CliProvider, boolean>> {
  const availability: Partial<Record<CliProvider, boolean>> = {};
  for (const provider of CLI_PROVIDERS) {
    availability[provider] = resolveCliExecutable(provider, env, config) !== null;
  }
  return availability;
}

export function parseBooleanEnv(value: string | null | undefined): boolean | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (normalized.length === 0) return null;
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return null;
}
