import { accessSync, constants as fsConstants, statSync } from "node:fs";
import path from "node:path";

function isExecutable(filePath: string): boolean {
  try {
    accessSync(filePath, fsConstants.X_OK);
  } catch {
    return false;
  }
  if (process.platform !== "win32") return true;
  try {
    return statSync(filePath).isFile();
  } catch (error) {
    // Windows can start the links of Microsoft Store apps, but stat on them fails with EACCES.
    return (error as NodeJS.ErrnoException).code === "EACCES";
  }
}

// On Windows, look for the file that Node starts (libuv, search_path): .com before .exe, and a name
// with a dot also as it is. It cannot start .cmd and .bat files, such as npm shims, without a shell.
function findProgram(filePath: string): string | null {
  if (process.platform !== "win32") return isExecutable(filePath) ? filePath : null;
  // The program may be started in another folder, so always give the full path.
  const fullPath = path.resolve(filePath);
  if (/\.(cmd|bat)$/i.test(fullPath)) return null;
  const candidates = [`${fullPath}.com`, `${fullPath}.exe`];
  if (path.basename(fullPath).includes(".")) candidates.unshift(fullPath);
  return candidates.find(isExecutable) ?? null;
}

// Windows names the variable "Path", and a copy of process.env is case-sensitive.
// Its entries may be quoted, also to contain a semicolon.
function readPathEntries(env: Record<string, string | undefined>): string[] {
  if (process.platform !== "win32") return (env.PATH ?? "").split(path.delimiter);
  const key = Object.keys(env).find((name) => name.toUpperCase() === "PATH");
  const value = env.PATH ?? (key && env[key]) ?? "";
  const entries = value.match(/(?:"[^"]*|'[^']*)?[^;]*/g) ?? [];
  return entries.map((entry) => entry.replace(/^["']|["']$/g, ""));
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
  const hasFolder = process.platform === "win32" && path.basename(binary) !== binary;
  if (hasFolder || path.isAbsolute(binary)) return findProgram(binary);
  for (const entry of readPathEntries(env)) {
    const found = entry && findProgram(path.join(entry, binary));
    if (found) return found;
  }
  return null;
}

/** Windows starts a bare name from the working folder first, so launch the file found in Path. */
export function resolveLaunchCommand(
  command: string,
  env: Record<string, string | undefined>,
): string {
  if (process.platform !== "win32") return command;
  return resolveExecutableInPath(command, env) ?? command;
}
