import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import JSON5 from "json5";
import { isRecord } from "../config/parse-helpers.js";
import { findConfigComment } from "../config/read.js";
import { CliError } from "../locale.js";

export function resolveRefreshFreeConfigPath(env: Record<string, string | undefined>): string {
  const home = env.HOME?.trim() || homedir();
  if (!home) throw new CliError("error.missingHome");
  return join(home, ".summarize", "config.json");
}

async function readConfigRoot(configPath: string): Promise<Record<string, unknown>> {
  let raw: string;
  try {
    raw = await readFile(configPath, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return {};
    throw error;
  }

  const comment = findConfigComment(raw);
  if (comment) {
    const location = { path: configPath, line: String(comment.line), col: String(comment.col) };
    if (comment.marker === "//") throw new CliError("error.configLineComment", location);
    throw new CliError("error.configBlockComment", location);
  }
  const parsed: unknown = JSON5.parse(raw);
  if (!isRecord(parsed)) throw new CliError("error.configObject", { configPath });
  return parsed;
}

export async function writeFreeModelConfig({
  env,
  candidates,
  setDefault,
}: {
  env: Record<string, string | undefined>;
  candidates: string[];
  setDefault: boolean;
}): Promise<string> {
  const configPath = resolveRefreshFreeConfigPath(env);
  const root = await readConfigRoot(configPath);
  const models = root.models;
  if (models !== undefined && !isRecord(models)) {
    throw new CliError("error.configModelsObject", { configPath });
  }
  root.models = { ...models, free: { rules: [{ candidates }] } };
  if (setDefault) root.model = "free";

  const configDir = dirname(configPath);
  await mkdir(configDir, { recursive: true, mode: 0o700 });
  await chmod(configDir, 0o700).catch(() => {});
  const tmp = `${configPath}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmp, `${JSON.stringify(root, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  await rename(tmp, configPath);
  await chmod(configPath, 0o600).catch(() => {});
  return configPath;
}
