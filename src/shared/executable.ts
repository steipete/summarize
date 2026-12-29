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

// Windows names the variable "Path", and a copy of process.env is case-sensitive.
// Its entries may be quoted; a file name cannot contain a quote there.
function readPathEnv(env: Record<string, string | undefined>): string {
  if (process.platform !== "win32") return env.PATH ?? "";
  const key = Object.keys(env).find((name) => name.toUpperCase() === "PATH");
  return (env.PATH ?? (key && env[key]) ?? "").replaceAll('"', "");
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

/** Windows starts a bare name from the working folder first, so launch the file found in Path. */
export function resolveLaunchCommand(
  command: string,
  env: Record<string, string | undefined>,
): string {
  if (process.platform !== "win32" || path.basename(command) !== command) return command;
  const found = resolveExecutableInPath(command, env);
  // The program may be started in another folder, so a relative Path entry needs the full path.
  return found ? path.resolve(found) : command;
}
