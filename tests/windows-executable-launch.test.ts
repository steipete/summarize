import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CliConfig } from "../src/config.js";
import { runCliModel } from "../src/llm/cli.js";
import { convertToMarkdownWithMarkitdown, type ExecFileFn } from "../src/markitdown.js";
import { readTweetWithBird, readTweetWithXurl } from "../src/run/bird.js";
import { resolveExecutableInPath } from "../src/shared/executable.js";
import { resolveRunnableTool } from "../src/slides/runtime.js";

const launched = vi.hoisted((): string[] => []);
vi.mock("../src/processes.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/processes.js")>()),
  execFileTracked: vi.fn((file: string, _args, _options, callback) => {
    launched.push(file);
    callback(null, "{}", "");
  }),
}));

const probe = vi.hoisted(() => vi.fn());
vi.mock("../src/run/env.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/run/env.js")>()),
  canSpawnCommand: probe,
}));
vi.mock("@steipete/summarize-core/ffmpeg", () => ({
  resolveBundledFfmpegCommand: () => "bundled",
}));

const originalPlatform = process.platform;
const dir = mkdtempSync(join(tmpdir(), "summarize-launch-"));
for (const name of ["claude", "uvx", "uv", "xurl", "bird", "ffmpeg"]) {
  writeFileSync(join(dir, `${name}.exe`), "", { mode: 0o755 });
}

const execFileImpl = ((file: string, _args, _options, callback) => {
  launched.push(file);
  callback(null, file.includes("uvx") ? "" : "ok", "");
}) as unknown as ExecFileFn;

const runClaude = (env: Record<string, string>, config: CliConfig | null = null) =>
  runCliModel({
    provider: "claude",
    prompt: "hi",
    model: null,
    allowTools: false,
    timeoutMs: 1000,
    env,
    execFileImpl,
    config,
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

  it("starts a configured command as it is written", async () => {
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(dir);
    try {
      await runClaude({ Path: dir }, { claude: { binary: "./claude.exe" } });
      await runClaude({ Path: dir, CLAUDE_PATH: "claude" });
      expect(launched).toEqual(["./claude.exe", "claude"]);
    } finally {
      cwd.mockRestore();
    }
  });

  it("starts a bare UVX_PATH as it is written", async () => {
    await convert("uvx");
    expect(launched).toEqual(["uvx", "uv"]);
  });

  it("uses the bundled ffmpeg when the discovered one does not run", async () => {
    const file = join(dir, "ffmpeg.exe");
    const findFfmpeg = (env: Record<string, string>) =>
      resolveRunnableTool({ binary: "ffmpeg", env, probeArgs: ["-version"] });
    probe.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect(await findFfmpeg({ Path: dir })).toBe("bundled");
    expect(await findFfmpeg({ Path: dir })).toBe(file);
    expect(probe.mock.calls.map(([{ command }]) => command)).toEqual([file, file]);

    // Other platforms use the program in PATH without a probe.
    Object.defineProperty(process, "platform", { value: "linux" });
    writeFileSync(join(dir, "ffmpeg"), "", { mode: 0o755 });
    expect(await findFfmpeg({ PATH: dir })).toBe(join(dir, "ffmpeg"));
    expect(probe).toHaveBeenCalledTimes(2);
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

  // The same file as Node picks: deps/uv/src/win/process.c, search_path.
  describe("choosing the file", () => {
    const makeDir = (name: string, files: string[], parent = tmpdir()) => {
      const folder = join(mkdtempSync(join(parent, "summarize-launch-")), name);
      mkdirSync(folder);
      for (const file of files) writeFileSync(join(folder, file), "", { mode: 0o755 });
      return folder;
    };

    it.each(['"', "'"])("keeps a semicolon inside a Path entry quoted with %s", (quote) => {
      const first = makeDir("Media;Tools", ["uvx.exe"]);
      const Path = `${quote}${first}${quote};${dir}`;
      expect(resolveExecutableInPath("uvx", { Path })).toBe(join(first, "uvx.exe"));
    });

    it("prefers .com to .exe in one folder, but the first folder wins", () => {
      const both = makeDir("both", ["uvx.com", "uvx.exe"]);
      expect(resolveExecutableInPath("uvx", { Path: `${both};${dir}` })).toBe(
        join(both, "uvx.com"),
      );
      expect(resolveExecutableInPath("uvx", { Path: `${dir};${both}` })).toBe(join(dir, "uvx.exe"));
    });

    it("tries a name with a dot as it is, then with a suffix", () => {
      const suffix = makeDir("suffix", ["python3.12.exe"]);
      const exact = makeDir("exact", ["python3.12", "python3.12.exe"]);
      expect(resolveExecutableInPath("python3.12", { Path: suffix })).toBe(
        join(suffix, "python3.12.exe"),
      );
      expect(resolveExecutableInPath("python3.12", { Path: exact })).toBe(
        join(exact, "python3.12"),
      );
    });

    it("looks for a command with a folder in the working folder, not in Path", () => {
      const tools = makeDir("tools", ["claude.exe"], process.cwd());
      const parent = join(tools, "..");
      try {
        const command = `${relative(process.cwd(), tools)}/claude`;
        expect(resolveExecutableInPath("tools/claude", { Path: parent })).toBeNull();
        expect(resolveExecutableInPath(command, { Path: "" })).toBe(join(tools, "claude.exe"));
        expect(resolveExecutableInPath(join(tools, "claude"), {})).toBe(join(tools, "claude.exe"));
      } finally {
        rmSync(parent, { recursive: true });
      }
    });
  });
});
