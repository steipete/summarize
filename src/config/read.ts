import { readFileSync } from "node:fs";
import { join } from "node:path";
import JSON5 from "json5";
import { isRecord } from "./parse-helpers.js";

export function resolveSummarizeConfigPath(env: Record<string, string | undefined>): string | null {
  const home = env.HOME?.trim() || env.USERPROFILE?.trim() || null;
  return home ? join(home, ".summarize", "config.json") : null;
}

export function findConfigComment(raw: string) {
  let quote: string | null = null;
  let line = 1;
  let col = 1;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === "\\") {
        i++;
        col += 2;
        continue;
      }
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "/" && (raw[i + 1] === "/" || raw[i + 1] === "*")) {
      return { marker: raw.slice(i, i + 2), line, col };
    }

    if (ch === "\n") {
      line++;
      col = 1;
    } else {
      col++;
    }
  }
  return null;
}

export function readParsedConfigFile(path: string): Record<string, unknown> | null {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return null;
  }

  const comment = findConfigComment(raw);
  if (comment) {
    const { marker, line, col } = comment;
    throw new Error(
      `Invalid config file ${path}: comments are not allowed (found ${marker} at ${line}:${col}).`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON5.parse(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid JSON in config file ${path}: ${message}`);
  }

  if (!isRecord(parsed)) {
    throw new Error(`Invalid config file ${path}: expected an object at the top level`);
  }

  return parsed;
}
