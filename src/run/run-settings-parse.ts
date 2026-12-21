import { parseCliProviderName, type CliProvider } from "../llm/provider-registry.js";
import { CliError } from "../locale.js";

export const parseOptionalSetting = <T>(
  raw: unknown,
  parse: (value: string) => T,
  strict: boolean,
): T | null => {
  if (typeof raw !== "string") return null;
  try {
    return parse(raw);
  } catch (error) {
    if (strict) throw error;
    return null;
  }
};

export type Transcriber = "auto" | "whisper" | "parakeet" | "canary";

export function parseTranscriber(value: unknown, strict: boolean): Transcriber | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (
    normalized === "auto" ||
    normalized === "whisper" ||
    normalized === "parakeet" ||
    normalized === "canary"
  )
    return normalized;
  if (strict) throw new CliError("error.transcriber", { transcriber: value });
  return null;
}

export const parseOptionalBoolean = (
  raw: unknown,
  strict: boolean,
  label: string,
): boolean | null => {
  if (typeof raw === "boolean") return raw;
  if (typeof raw !== "string") return null;
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === "true" || normalized === "1" || normalized === "yes" || normalized === "on") {
    return true;
  }
  if (normalized === "false" || normalized === "0" || normalized === "no" || normalized === "off") {
    return false;
  }
  if (strict) {
    throw new CliError("error.unsupportedOption", { label, raw });
  }
  return null;
};

export const parseOptionalCliProviderOrder = (
  raw: unknown,
  strict: boolean,
): CliProvider[] | null => {
  if (raw == null) return null;
  const items: string[] = Array.isArray(raw)
    ? raw.filter((entry): entry is string => typeof entry === "string")
    : typeof raw === "string"
      ? raw.split(/[,\s]+/).filter(Boolean)
      : [];
  if (items.length === 0) {
    if (strict) throw new CliError("error.cliOrder", { value: String(raw) });
    return null;
  }
  const out: CliProvider[] = [];
  for (const item of items) {
    const provider = parseCliProviderName(item);
    if (!provider) {
      if (strict) throw new CliError("error.cliOrderProvider", { item });
      return null;
    }
    if (!out.includes(provider)) out.push(provider);
  }
  return out;
};
