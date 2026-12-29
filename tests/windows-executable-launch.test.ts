import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCliModel } from "../src/llm/cli.js";
import { convertToMarkdownWithMarkitdown, type ExecFileFn } from "../src/markitdown.js";
import { readTweetWithBird, readTweetWithXurl } from "../src/run/bird.js";

const launched = vi.hoisted((): string[] => []);
vi.mock("../src/processes.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/processes.js")>()),
  execFileTracked: vi.fn((file: string, _args, _options, callback) => {
    launched.push(file);
    callback(null, "{}", "");
  }),
}));

const originalPlatform = process.platform;
const dir = mkdtempSync(join(tmpdir(), "summarize-launch-"));
for (const name of ["claude", "uvx", "uv", "xurl", "bird"]) {
  writeFileSync(join(dir, `${name}.exe`), "", { mode: 0o755 });
}

const execFileImpl = ((file: string, _args, _options, callback) => {
  launched.push(file);
  callback(null, file.includes("uvx") ? "" : "ok", "");
}) as unknown as ExecFileFn;

const runClaude = (env: Record<string, string>) =>
  runCliModel({
    provider: "claude",
    prompt: "hi",
    model: null,
    allowTools: false,
    timeoutMs: 1000,
    env,
    execFileImpl,
    config: null,
  });

const convert = (uvxCommand: string | null) =>
  convertToMarkdownWithMarkitdown({
    bytes: new Uint8Array([1]),
    filenameHint: "scan.pdf",
    mediaTypeHint: "application/pdf",
    uvxCommand,
    timeoutMs: 1000,
    env: { Path: dir, OPENAI_API_KEY: "test" },
    execFileImpl,
    ocrFallback: true,
  });

const readTweets = async () => {
  const request = { url: "https://x.com/user/status/1", timeoutMs: 1000, env: { Path: dir } };
  await readTweetWithXurl(request).catch(() => {});
  await readTweetWithBird(request).catch(() => {});
};

// Windows starts a bare name from the working folder before it looks at Path.
describe("launching the discovered Windows program", () => {
  beforeEach(() => {
    launched.length = 0;
    Object.defineProperty(process, "platform", { value: "win32" });
  });
  afterEach(() => {
    Object.defineProperty(process, "platform", { value: originalPlatform });
  });

  it("starts AI CLIs by full path", async () => {
    await runClaude({ Path: dir });
    expect(launched).toEqual([join(dir, "claude.exe")]);
  });

  it("starts uvx and uv by full path", async () => {
    await convert(null);
    expect(launched).toEqual([join(dir, "uvx.exe"), join(dir, "uv.exe")]);
  });

  it("starts X clients by full path", async () => {
    await readTweets();
    expect(launched).toEqual([join(dir, "xurl.exe"), join(dir, "bird.exe")]);
  });

  it("keeps explicit paths, and bare names on other platforms", async () => {
    await runClaude({ Path: dir, CLAUDE_PATH: "./tools/claude.exe" });
    await convert("/custom/uvx");
    Object.defineProperty(process, "platform", { value: "linux" });
    await runClaude({ PATH: dir });
    await convert(null);
    await readTweets();
    expect(launched).toEqual([
      "./tools/claude.exe",
      "/custom/uvx",
      join("/custom", "uv"),
      "claude",
      "uvx",
      "uv",
      "xurl",
      "bird",
    ]);
  });
});
