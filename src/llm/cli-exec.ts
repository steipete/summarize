import type { ExecFileException } from "node:child_process";
import type { ExecFileFn } from "../markitdown.js";
import type { ResolvedCliRunOptions } from "./cli-runners/types.js";

type CliExecError = ExecFileException & {
  cmd?: string;
  killed?: boolean;
  signal?: NodeJS.Signals | null;
};

export class CliInterruptedError extends Error {
  readonly exitCode: number;
  readonly silent = true;
  readonly signal: NodeJS.Signals;

  constructor(signal: NodeJS.Signals) {
    super(`Interrupted by ${signal}`);
    this.name = "CliInterruptedError";
    this.signal = signal;
    this.exitCode = signal === "SIGTERM" ? 143 : 130;
  }
}

function toUtf8String(value: string | Buffer): string {
  return typeof value === "string" ? value : value.toString("utf8");
}

function formatErrorMessageWithStderr(
  message: string,
  stderrText: string,
  separator: ": " | "\n" = ": ",
): string {
  const trimmedStderr = stderrText.trim();
  if (!trimmedStderr || message.includes(trimmedStderr)) return message;
  return `${message}${separator}${trimmedStderr}`;
}

function formatTimeoutLabel(timeoutMs: number): string {
  if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
    if (timeoutMs % 60_000 === 0) return `${Math.floor(timeoutMs / 60_000)}m`;
    if (timeoutMs % 1000 === 0) return `${Math.floor(timeoutMs / 1000)}s`;
    return `${Math.floor(timeoutMs)}ms`;
  }
  return "unknown time";
}

function isExecTimeoutError(error: CliExecError): boolean {
  const code = Buffer.isBuffer(error.code) ? toUtf8String(error.code) : error.code;
  if (typeof code === "string" && code.toUpperCase() === "ETIMEDOUT") return true;
  return error.killed === true && error.signal === "SIGTERM";
}

function getExecErrorMessage(error: CliExecError): string {
  return typeof error.message === "string" && error.message.trim().length > 0
    ? error.message.trim()
    : "CLI command failed";
}

function getExecCommand(
  error: CliExecError,
  cmd: string,
  args: string[],
  redactedCommand?: string,
): string {
  if (typeof redactedCommand === "string" && redactedCommand.trim().length > 0) {
    return redactedCommand.trim();
  }
  return typeof error.cmd === "string" && error.cmd.trim().length > 0
    ? error.cmd.trim()
    : [cmd, ...args].join(" ");
}

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException("This operation was aborted", "AbortError");
}

export function hasAnyFlag(args: string[], flags: string[]): boolean {
  return args.some((arg) => flags.some((flag) => arg === flag || arg.startsWith(`${flag}=`)));
}

function isClosedPipe(error: unknown) {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "EPIPE" || code === "ERR_STREAM_DESTROYED";
}

export async function execCliWithInput({
  execFileImpl,
  binary: cmd,
  args,
  input = "",
  timeoutMs,
  env,
  cwd,
  signal,
  redactedCommand,
  failureHint,
  inheritEnv = true,
}: Pick<
  ResolvedCliRunOptions,
  "binary" | "execFileImpl" | "timeoutMs" | "env" | "cwd" | "signal"
> & {
  args: string[];
  input?: string;
  redactedCommand?: string;
  failureHint?: string;
  inheritEnv?: boolean;
}): Promise<string> {
  return await new Promise((resolve, reject) => {
    let interruptedSignal: NodeJS.Signals | null = null;
    let aborted = false;
    let child: ReturnType<ExecFileFn> | null = null;
    const killChild = (signal: NodeJS.Signals) => {
      try {
        child?.kill(signal);
      } catch {
        // The process may have exited before signal delivery.
      }
    };
    const forwardSignal = (signal: NodeJS.Signals) => {
      if (interruptedSignal) return;
      interruptedSignal = signal;
      killChild(signal);
    };
    const handleSigint = () => forwardSignal("SIGINT");
    const handleSigterm = () => forwardSignal("SIGTERM");
    const handleAbort = () => {
      if (aborted) return;
      aborted = true;
      killChild("SIGTERM");
    };
    const cleanupSignalHandlers = () => {
      process.removeListener("SIGINT", handleSigint);
      process.removeListener("SIGTERM", handleSigterm);
      signal?.removeEventListener("abort", handleAbort);
    };

    if (signal?.aborted) {
      reject(abortReason(signal));
      return;
    }

    // Run before progress UI exit handlers so active CLI backends don't survive Ctrl+C.
    process.prependOnceListener("SIGINT", handleSigint);
    process.prependOnceListener("SIGTERM", handleSigterm);
    signal?.addEventListener("abort", handleAbort, { once: true });

    try {
      child = execFileImpl(
        cmd,
        args,
        {
          timeout: timeoutMs,
          env: inheritEnv ? { ...process.env, ...env } : env,
          cwd,
          maxBuffer: 50 * 1024 * 1024,
        },
        (error, stdout, stderr) => {
          cleanupSignalHandlers();
          if (aborted && signal) {
            reject(abortReason(signal));
            return;
          }
          if (interruptedSignal) {
            reject(new CliInterruptedError(interruptedSignal));
            return;
          }
          if (!error) {
            resolve(toUtf8String(stdout));
            return;
          }
          let message: string;
          const timedOut = isExecTimeoutError(error);
          if (timedOut) {
            message = `CLI command timed out after ${formatTimeoutLabel(timeoutMs)}: ${getExecCommand(error, cmd, args, redactedCommand)}. Increase --timeout (e.g. 5m).`;
          } else {
            message = redactedCommand
              ? `CLI command failed: ${redactedCommand}`
              : getExecErrorMessage(error);
            if (failureHint) message += `\n${failureHint}`;
          }
          // Redacted commands may echo a transformed prompt on either stream or in the cause.
          if (redactedCommand) {
            reject(Object.assign(new Error(message), { stdout: "" }));
            return;
          }
          const detail = formatErrorMessageWithStderr(
            message,
            toUtf8String(stderr),
            timedOut ? "\n" : ": ",
          );
          // Some providers report terminal failures as structured stdout.
          reject(
            Object.assign(new Error(detail, { cause: error }), { stdout: toUtf8String(stdout) }),
          );
        },
      );
    } catch (error) {
      cleanupSignalHandlers();
      reject(redactedCommand ? new Error(`CLI command failed: ${redactedCommand}`) : error);
      return;
    }

    if (aborted) killChild("SIGTERM");

    if (child.stdin) {
      const stdin = child.stdin;
      if (typeof stdin.on === "function") {
        stdin.on("error", (error: NodeJS.ErrnoException) => {
          if (!isClosedPipe(error)) reject(error);
        });
      }
      try {
        stdin.write(input);
        stdin.end();
      } catch (error) {
        if (!isClosedPipe(error)) reject(error);
      }
    }
  });
}
