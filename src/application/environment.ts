import { accessSync, constants as fsConstants } from "node:fs";
import path from "node:path";
import type { CliProvider, SummarizeConfig } from "../config.js";
import { isCliDisabled, resolveCliBinary } from "../llm/cli.js";
import { CLI_PROVIDERS } from "../llm/provider-registry.js";

function isExecutable(filePath: string): boolean {
  try {
    accessSync(filePath, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

// Windows names the variable "Path", and a copy of process.env is case-sensitive.
function readPathEnv(env: Record<string, string | undefined>): string {
  if (env.PATH !== undefined || process.platform !== "win32") return env.PATH ?? "";
  const key = Object.keys(env).find((name) => name.toUpperCase() === "PATH");
  return (key && env[key]) || "";
}

export function resolveExecutableInPath(
  binary: string,
  env: Record<string, string | undefined>,
  explicitEnvKey?: string,
): string | null {
  const explicit =
    explicitEnvKey && typeof env[explicitEnvKey] === "string" ? env[explicitEnvKey]?.trim() : "";
  if (explicit) binary = explicit;
  if (!binary) return null;
  if (path.isAbsolute(binary)) {
    return isExecutable(binary) ? binary : null;
  }
  // Without a shell, Windows starts a bare name only as an .exe file, not as an npm .cmd shim.
  const fileName = process.platform === "win32" && !path.extname(binary) ? `${binary}.exe` : binary;
  for (const entry of readPathEnv(env).split(path.delimiter)) {
    if (!entry) continue;
    const candidate = path.join(entry, fileName);
    if (isExecutable(candidate)) return candidate;
  }
  return null;
}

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
