import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { CliInterruptedError, execCliWithInput } from "../src/llm/cli-exec.js";
import type { ExecFileFn } from "../src/markitdown.js";

const command = { binary: "slow-cli", args: [], input: "prompt", timeoutMs: 10_000, env: {} };

function startCommand(signal?: AbortSignal) {
  const kill = vi.fn();
  let callback: Parameters<ExecFileFn>[3] | undefined;
  const execFileImpl = vi.fn((_cmd, _args, _options, cb) => {
    callback = cb;
    return { kill, stdin: { write: vi.fn(), end: vi.fn() } };
  });
  const promise = execCliWithInput({
    ...command,
    execFileImpl: execFileImpl as unknown as ExecFileFn,
    signal,
  });
  const finish = (signal: NodeJS.Signals) =>
    callback?.(Object.assign(new Error("terminated"), { signal, killed: true }), "", "");
  return { execFileImpl, kill, finish, promise };
}

describe("execCliWithInput signals", () => {
  it("reports the CLI failure when stdin is already closed", async () => {
    const stdin = new EventEmitter() as EventEmitter & {
      write: (chunk: string) => boolean;
      end: () => void;
    };
    stdin.write = () => {
      queueMicrotask(() => {
        stdin.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
      });
      return true;
    };
    stdin.end = () => {};
    let callback: Parameters<ExecFileFn>[3] | undefined;
    const execFileImpl: ExecFileFn = ((_cmd, _args, _options, cb) => {
      callback = cb;
      return { kill: vi.fn(), stdin } as unknown as ReturnType<ExecFileFn>;
    }) as ExecFileFn;

    const promise = execCliWithInput({ ...command, execFileImpl });
    callback?.(
      Object.assign(new Error("CLI exited before reading the prompt"), { code: 1 }),
      "",
      "boom",
    );

    await expect(promise).rejects.toThrow("CLI exited before reading the prompt");
  });

  it("terminates the active child when the request aborts", async () => {
    const controller = new AbortController();
    const { promise, finish, kill } = startCommand(controller.signal);
    controller.abort();
    finish("SIGTERM");
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    expect(kill).toHaveBeenCalledWith("SIGTERM");
  });

  it("does not start a child for an already-aborted request", async () => {
    const { execFileImpl, promise } = startCommand(AbortSignal.abort());
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    expect(execFileImpl).not.toHaveBeenCalled();
  });

  it.each([
    ["SIGINT", 130],
    ["SIGTERM", 143],
  ] as const)("forwards %s and restores both listeners", async (signal, exitCode) => {
    const beforeSigint = process.listenerCount("SIGINT");
    const beforeSigterm = process.listenerCount("SIGTERM");
    const { promise, finish, kill } = startCommand();
    process.emit(signal);
    finish(signal);
    await expect(promise).rejects.toMatchObject({ exitCode, signal, silent: true });
    await expect(promise).rejects.toBeInstanceOf(CliInterruptedError);
    expect(kill).toHaveBeenCalledExactlyOnceWith(signal);
    expect(process.listenerCount("SIGINT")).toBe(beforeSigint);
    expect(process.listenerCount("SIGTERM")).toBe(beforeSigterm);
  });

  it("returns stdout intact and closes stdin for file-based prompts", async () => {
    const stdin = { write: vi.fn(), end: vi.fn() };
    const execFileImpl = vi.fn((_cmd, _args, _options, cb) => {
      cb(null, Buffer.from(" response\n"), "warning");
      return { stdin };
    });
    await expect(
      execCliWithInput({
        binary: "cli",
        args: [],
        env: {},
        timeoutMs: 1000,
        execFileImpl: execFileImpl as unknown as ExecFileFn,
      }),
    ).resolves.toBe(" response\n");
    expect(stdin.write).toHaveBeenCalledWith("");
    expect(stdin.end).toHaveBeenCalledOnce();
  });

  it("keeps the child-process cause when no redaction is requested", async () => {
    const execError = Object.assign(new Error("boom"), { code: 1 });
    const execFileImpl: ExecFileFn = ((_cmd, _args, _options, cb) => {
      cb?.(execError, "", "");
      return {
        stdin: {
          write: vi.fn(),
          end: vi.fn(),
        },
      } as unknown as ReturnType<ExecFileFn>;
    }) as ExecFileFn;

    const error = await execCliWithInput({
      execFileImpl,
      binary: "cli",
      args: ["--flag"],
      input: "",
      timeoutMs: 10_000,
      env: {},
    }).catch((value: unknown) => value);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("boom");
    expect((error as Error & { cause?: unknown }).cause).toBe(execError);
  });

  it("uses a caller-provided redacted command for timeout errors", async () => {
    const secret = "raw secret";
    const execError = Object.assign(new Error("timed out"), {
      code: "ETIMEDOUT",
      cmd: `cli --secret ${secret}`,
    });
    const execFileImpl: ExecFileFn = ((_cmd, _args, _options, cb) => {
      cb?.(execError, `stdout ${secret}`, `stderr ${secret}`);
      return {
        stdin: {
          write: vi.fn(),
          end: vi.fn(),
        },
      } as unknown as ReturnType<ExecFileFn>;
    }) as ExecFileFn;

    const error = await execCliWithInput({
      execFileImpl,
      binary: "cli",
      args: ["--secret", secret],
      input: "",
      timeoutMs: 2_000,
      env: {},
      redactedCommand: "cli --secret [redacted]",
    }).catch((value: unknown) => value);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("cli --secret [redacted]");
    expect(error).toMatchObject({ stdout: "" });
    expect((error as Error).message).not.toContain("stderr");
    expect((error as Error).message).not.toContain(secret);
    expect((error as Error & { cause?: unknown }).cause).toBeUndefined();
  });

  it("omits the child-process cause when only a redacted command is provided", async () => {
    const execError = Object.assign(new Error("Command failed: cli --secret raw"), { code: 1 });
    const execFileImpl: ExecFileFn = ((_cmd, _args, _options, cb) => {
      cb?.(execError, "", "");
      return {
        stdin: {
          write: vi.fn(),
          end: vi.fn(),
        },
      } as unknown as ReturnType<ExecFileFn>;
    }) as ExecFileFn;

    const error = await execCliWithInput({
      execFileImpl,
      binary: "cli",
      args: ["--secret", "raw"],
      input: "",
      timeoutMs: 2_000,
      env: {},
      redactedCommand: "cli --secret [redacted]",
    }).catch((value: unknown) => value);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("cli --secret [redacted]");
    expect((error as Error).message).not.toContain("raw");
    expect((error as Error & { cause?: unknown }).cause).toBeUndefined();
  });

  it("sanitizes synchronous launch errors for redacted commands", async () => {
    const secret = "raw secret";
    const execFileImpl: ExecFileFn = (() => {
      throw new TypeError(`The argument contains a null byte: ${secret}`);
    }) as ExecFileFn;

    const error = await execCliWithInput({
      execFileImpl,
      binary: "cli",
      args: ["--secret", secret],
      input: "",
      timeoutMs: 2_000,
      env: {},
      redactedCommand: "cli --secret [redacted]",
    }).catch((value: unknown) => value);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("CLI command failed: cli --secret [redacted]");
    expect((error as Error).message).not.toContain(secret);
    expect((error as Error & { cause?: unknown }).cause).toBeUndefined();
  });
});
