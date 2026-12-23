import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { CommanderError } from "commander";
import { cliErrorText, createCliTranslator, resolveCliLocaleFromArgs } from "./locale.js";
import { terminateTrackedProcesses } from "./processes.js";
import { runCli } from "./run.js";
import { isRichTty } from "./run/terminal.js";

export type CliMainArgs = {
  argv: string[];
  env: Record<string, string | undefined>;
  fetch: typeof fetch;
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
  exit: (code: number) => void;
  setExitCode: (code: number) => void;
};

export function handlePipeErrors(stream: NodeJS.WritableStream, exit: (code: number) => void) {
  stream.on("error", (error: unknown) => {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === "EPIPE") {
      exit(0);
      return;
    }
    throw error;
  });
}

export function installCliSignalHandlers(exit: (code: number) => void): () => void {
  let handled = false;
  const handleSignal = (signal: "SIGINT" | "SIGTERM" | "SIGHUP", exitCode: number) => {
    if (handled) return;
    handled = true;
    terminateTrackedProcesses(signal);
    queueMicrotask(() => exit(exitCode));
  };
  const handleSigint = () => handleSignal("SIGINT", 130);
  const handleSigterm = () => handleSignal("SIGTERM", 143);
  const handleSighup = () => handleSignal("SIGHUP", 129);
  process.once("SIGINT", handleSigint);
  process.once("SIGTERM", handleSigterm);
  if (process.platform !== "win32") process.once("SIGHUP", handleSighup);
  return () => {
    process.removeListener("SIGINT", handleSigint);
    process.removeListener("SIGTERM", handleSigterm);
    if (process.platform !== "win32") process.removeListener("SIGHUP", handleSighup);
  };
}

function parseDotenv(text: string): Record<string, string> {
  const out: Record<string, string> = {};

  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    let line = trimmed;
    if (line.startsWith("export ")) line = line.slice("export ".length).trim();

    const equalsIndex = line.indexOf("=");
    if (equalsIndex <= 0) continue;

    const key = line.slice(0, equalsIndex).trim();
    if (!key) continue;

    let value = line.slice(equalsIndex + 1).trim();

    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.endsWith(quote) && value.length >= 2) {
      value = value.slice(1, -1);
    } else {
      const commentIndex = value.search(/\s+#/);
      if (commentIndex !== -1) value = value.slice(0, commentIndex).trimEnd();
    }

    out[key] = value;
  }

  return out;
}

async function loadDotenvFromCwd(): Promise<Record<string, string>> {
  const dotenvPath = join(process.cwd(), ".env");
  try {
    const text = await readFile(dotenvPath, "utf8");
    return parseDotenv(text);
  } catch {
    return {};
  }
}

function stripAnsi(input: string): string {
  // Minimal, good-enough ANSI stripper for error output. We only use this for non-verbose errors.
  let out = "";

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch !== "\u001b") {
      out += ch;
      continue;
    }

    const next = input[i + 1];
    if (next === "[") {
      // CSI: ESC [ ... <final>
      i += 2;
      while (i < input.length) {
        const c = input[i];
        if ((c >= "A" && c <= "Z") || (c >= "a" && c <= "z")) break;
        i += 1;
      }
      continue;
    }

    if (next === "]") {
      // OSC: ESC ] ... (BEL | ESC \)
      i += 2;
      while (i < input.length) {
        const c = input[i];
        if (c === "\u0007") break;
        if (c === "\u001b" && input[i + 1] === "\\") {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Unknown ESC sequence (or stray ESC): drop the next character too to avoid leaving artifacts.
    if (typeof next === "string") {
      i += 1;
    }
  }

  return out;
}

export async function runCliMain({
  argv,
  env,
  fetch,
  stdout,
  stderr,
  exit,
  setExitCode,
}: CliMainArgs): Promise<void> {
  handlePipeErrors(stdout, exit);
  handlePipeErrors(stderr, exit);
  const cleanupSignalHandlers = installCliSignalHandlers(exit);

  const verbose =
    argv.includes("--verbose") ||
    argv.includes("--verbose=true") ||
    argv.includes("--debug") ||
    argv.includes("--debug=true");

  let locale = resolveCliLocaleFromArgs(argv, env);
  try {
    await runCli(argv, {
      env,
      fetch,
      stdout,
      stderr,
      loadEnv:
        env === process.env
          ? async () => {
              const merged = { ...(await loadDotenvFromCwd()), ...env };
              locale = resolveCliLocaleFromArgs(argv, merged);
              return merged;
            }
          : undefined,
    });
  } catch (error: unknown) {
    if (error instanceof CommanderError) {
      setExitCode(error.exitCode);
      return;
    }

    const exitCode = (error as { exitCode?: unknown } | null)?.exitCode;
    if ((error as { silent?: unknown } | null)?.silent === true && typeof exitCode === "number") {
      setExitCode(exitCode);
      return;
    }

    if (isRichTty(stderr)) stderr.write("\n");

    if (verbose && error instanceof Error && typeof error.stack === "string") {
      stderr.write(`${error.stack}\n`);
      const cause = (error as Error & { cause?: unknown }).cause;
      if (cause instanceof Error && typeof cause.stack === "string") {
        stderr.write(`${createCliTranslator(locale)("error.cause", { stack: cause.stack })}\n`);
      }
      setExitCode(1);
      return;
    }

    const message = cliErrorText(error, locale);
    // Opaque errors can match UI catalog keys; preserve the original diagnostic.
    stderr.write(`${stripAnsi(message)}\n`);
    setExitCode(typeof exitCode === "number" ? exitCode : 1);
  } finally {
    cleanupSignalHandlers();
  }
}
