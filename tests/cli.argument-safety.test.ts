import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCliMain } from "../src/cli-main.js";
import { loadSummarizeConfig } from "../src/config.js";
import { runDaemonServer } from "../src/daemon/server.js";
import { refreshFree } from "../src/refresh-free.js";
import { runCli } from "../src/run.js";
import { extractSlidesForSource } from "../src/slides/index.js";
import { captureStream } from "./helpers/streams.js";

vi.mock("../src/daemon/server.js", () => ({ runDaemonServer: vi.fn() }));
vi.mock("../src/refresh-free.js", () => ({ refreshFree: vi.fn() }));
vi.mock("../src/config.js", { spy: true });
vi.mock("../src/slides/index.js", { spy: true });

describe("CLI arguments before I/O", () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "summarize-args-"));
    mkdirSync(join(home, ".summarize"));
    writeFileSync(join(home, ".summarize/config.json"), "{}");
    writeFileSync(join(home, "note.txt"), "Synthetic confidential note.");
    writeFileSync(join(home, "fixture.mp4"), "synthetic");
    vi.mocked(extractSlidesForSource).mockRejectedValue(new Error("unexpected extraction"));
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
    vi.clearAllMocks();
  });

  async function run(argv: string[]) {
    const stdout = captureStream();
    const stderr = captureStream();
    const fetch = vi.fn<typeof globalThis.fetch>();
    let code = 0;
    await runCliMain({
      argv,
      env: { HOME: home, PATH: "", SUMMARIZE_LOCALE: "en" },
      fetch,
      stdout: stdout.stream,
      stderr: stderr.stream,
      exit: (value) => {
        code = value;
      },
      setExitCode: (value) => {
        code = value;
      },
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(runDaemonServer).not.toHaveBeenCalled();
    expect(refreshFree).not.toHaveBeenCalled();
    expect(extractSlidesForSource).not.toHaveBeenCalled();
    expect(readFileSync(join(home, "note.txt"), "utf8")).toBe("Synthetic confidential note.");
    expect(readFileSync(join(home, ".summarize/config.json"), "utf8")).toBe("{}");
    expect(readdirSync(join(home, ".summarize"))).toEqual(["config.json"]);
    expect(loadSummarizeConfig).not.toHaveBeenCalled();
    return { code, out: stdout.getText(), err: stderr.getText() };
  }

  it("never extracts an explicit --cli value as a missing input", async () => {
    const result = await run(["--extract", `--cli=${join(home, "note.txt")}`]);
    expect(result.code).toBe(1);
    expect(result.out).not.toContain("Synthetic confidential note.");
  });

  it.each(["--prompt", "--prompt-file"])(
    "shows help instead of reading %s or extracting a file",
    async (flag) => {
      const result = await run(["--extract", flag, "--help", join(home, "note.txt")]);
      expect(result).toMatchObject({
        code: 0,
        err: "",
        out: expect.stringContaining("Usage: summarize"),
      });
      expect(result.out).not.toContain("Synthetic confidential note.");
    },
  );
  it.each([
    [["daemon", "run", "--token", "fixture"], "--port"],
    [["refresh-free"], "--runs"],
    [["slides", "fixture.mp4"], "--output"],
  ] as const)("stops %j before a blank %s can use a default", async (args, flag) => {
    const result = await run([
      ...args.map((arg) => (arg === "fixture.mp4" ? join(home, arg) : arg)),
      flag,
      "",
    ]);
    expect(result).toEqual({ code: 1, out: "", err: expect.stringContaining(flag) });
  });
});

describe("argument validation before dotenv and prompt reads", () => {
  it.each([
    ["--prompt-file", "missing.txt"],
    ["--locale", "--", "note.txt"],
    ["--prompt", "--locale", "en", "note.txt"],
    ["--prompt", "valid", "--prompt=", "note.txt"],
    ["--locale=", "daemon", "status"],
    ["daemon", "install"],
    ["daemon", "run", "--port", "1.5"],
    ["daemon", "run", "--token", "fixture", "--port"],
    ["refresh-free", "--runs"],
    ["slides"],
    ["slides", "  "],
    ["--", "  "],
    ["--clear-cache", "--", ""],
  ])("rejects %j without starting the command", async (...argv) => {
    const loadEnv = vi.fn(async () => ({}));
    await expect(
      runCli(argv, {
        env: {},
        loadEnv,
        fetch: vi.fn(),
        stdout: captureStream().stream,
        stderr: captureStream().stream,
      }),
    ).rejects.toThrow();
    expect(loadEnv).not.toHaveBeenCalled();
  });
});
