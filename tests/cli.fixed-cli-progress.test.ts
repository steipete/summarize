import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import type { ExecFileFn } from "../src/markitdown.js";
import { runCli } from "../src/run.js";
import { executableName } from "./helpers/executable-name.js";
import { captureStream, discardStream } from "./helpers/streams.js";

describe("CLI selection with TTY progress", () => {
  it.each([
    { binary: "gemini", args: ["--model", "cli/gemini/gemini-3-flash-preview"] },
    { binary: "gemini", args: ["--cli", "gemini"] },
    { binary: "claude", args: ["--cli", "Claude"] },
    { binary: "gemini", args: ["--cli"] },
  ])("runs $binary for $args", async ({ binary, args }) => {
    const binDir = await fs.mkdtemp(path.join(tmpdir(), "summarize-bin-"));
    onTestFinished(() => fs.rm(binDir, { recursive: true, force: true }));
    await fs.writeFile(path.join(binDir, executableName(binary)), "#!/bin/sh\necho ok\n", {
      mode: 0o755,
    });
    const html = `<!doctype html><html><head><title>Ok</title></head><body><article><p>${"A".repeat(2000)}</p></article></body></html>`;
    const commands: string[] = [];
    const execFile = ((cmd, _args, _options, cb) => {
      commands.push(path.basename(cmd));
      cb?.(null, JSON.stringify({ response: "ok" }), "");
      return { stdin: { write: () => {}, end: () => {} } } as unknown as ReturnType<ExecFileFn>;
    }) as ExecFileFn;
    const stdout = captureStream();
    const limits = args.length === 1 ? ["--max-output-tokens", "50"] : [];
    await runCli([...args, "https://example.com", ...limits, "--timeout", "2s"], {
      env: { PATH: binDir, TERM: "xterm-256color" },
      fetch: async () => new Response(html),
      execFile,
      stdout: stdout.stream,
      stderr: Object.assign(discardStream(), { isTTY: true, columns: 120 }),
    });
    expect(commands).toContain(executableName(binary));
    expect(stdout.getText()).toContain("ok");
  });
});
