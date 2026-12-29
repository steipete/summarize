import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  parseBooleanEnv,
  resolveCliAvailability,
  resolveExecutableInPath,
} from "../src/application/environment.js";
import {
  canSpawnCommand,
  hasUvxCli,
  parseCliProviderArg,
  parseCliUserModelId,
} from "../src/run/env.js";
import { resolveLaunchCommand } from "../src/shared/executable.js";
import { executableName } from "./helpers/executable-name.js";

const makeBin = (name: string) => {
  const dir = mkdtempSync(join(tmpdir(), "summarize-run-env-"));
  const file = join(dir, executableName(name));
  writeFileSync(file, "#!/bin/sh\nexit 0\n");
  chmodSync(file, 0o755);
  return { dir, file };
};

describe("run/env", () => {
  it("resolves executables in PATH and absolute paths", () => {
    const uvx = makeBin("uvx");

    expect(resolveExecutableInPath("uvx", { PATH: uvx.dir })).toBe(uvx.file);
    expect(resolveExecutableInPath(uvx.file, { PATH: "" })).toBe(uvx.file);
    expect(resolveExecutableInPath("missing", { PATH: uvx.dir })).toBeNull();
    expect(resolveExecutableInPath("", { PATH: uvx.dir })).toBeNull();
    expect(resolveExecutableInPath("missing", { TOOL_PATH: ` ${uvx.file} ` }, "TOOL_PATH")).toBe(
      uvx.file,
    );
    expect(
      resolveExecutableInPath("missing", { PATH: uvx.dir, TOOL_PATH: "uvx" }, "TOOL_PATH"),
    ).toBe(uvx.file);
    expect(resolveExecutableInPath("uvx", { PATH: uvx.dir, TOOL_PATH: " " }, "TOOL_PATH")).toBe(
      uvx.file,
    );
    expect(
      resolveExecutableInPath("uvx", { PATH: uvx.dir, TOOL_PATH: "missing" }, "TOOL_PATH"),
    ).toBeNull();
  });

  it("finds .exe files through the Windows Path variable", () => {
    const originalPlatform = process.platform;
    Object.defineProperty(process, "platform", { value: "win32" });
    try {
      const claude = makeBin("claude");
      expect(resolveExecutableInPath("claude", { Path: claude.dir })).toBe(claude.file);
      expect(resolveExecutableInPath("claude.exe", { Path: claude.dir })).toBe(claude.file);
      expect(resolveExecutableInPath("claude", { Path: claude.dir, PATH: "" })).toBeNull();
      expect(resolveCliAvailability({ env: { Path: claude.dir }, config: null }).claude).toBe(true);
    } finally {
      Object.defineProperty(process, "platform", { value: originalPlatform });
    }
  });

  it("reads quoted Windows Path entries", () => {
    const originalPlatform = process.platform;
    Object.defineProperty(process, "platform", { value: "win32" });
    try {
      const ffmpeg = makeBin("ffmpeg");
      expect(resolveExecutableInPath("ffmpeg", { Path: `"${ffmpeg.dir}"` })).toBe(ffmpeg.file);
    } finally {
      Object.defineProperty(process, "platform", { value: originalPlatform });
    }
  });

  it("skips a Windows folder that is named like the program", () => {
    const originalPlatform = process.platform;
    Object.defineProperty(process, "platform", { value: "win32" });
    try {
      const ffmpeg = makeBin("ffmpeg");
      const folder = mkdtempSync(join(tmpdir(), "summarize-run-env-"));
      mkdirSync(join(folder, "ffmpeg.exe"));
      const link = mkdtempSync(join(tmpdir(), "summarize-run-env-"));
      symlinkSync(folder, join(link, "ffmpeg.exe"), "junction");
      const Path = [folder, link, ffmpeg.dir].join(";");
      expect(resolveExecutableInPath("ffmpeg", { Path })).toBe(ffmpeg.file);
    } finally {
      Object.defineProperty(process, "platform", { value: originalPlatform });
    }
  });

  it("launches a program from a relative Windows Path entry by its full path", () => {
    const originalPlatform = process.platform;
    const dir = mkdtempSync(join(process.cwd(), "summarize-run-env-"));
    Object.defineProperty(process, "platform", { value: "win32" });
    try {
      writeFileSync(join(dir, "codex.exe"), "", { mode: 0o755 });
      const Path = relative(process.cwd(), dir);
      expect(resolveLaunchCommand("codex", { Path })).toBe(resolve(dir, "codex.exe"));
    } finally {
      Object.defineProperty(process, "platform", { value: originalPlatform });
      rmSync(dir, { recursive: true });
    }
  });

  // Windows can start these Store links, but stat() on them fails with EACCES.
  const storeLink = join(process.env.LOCALAPPDATA ?? "", "Microsoft", "WindowsApps", "winget.exe");
  const hasStoreLink =
    process.platform === "win32" && lstatSync(storeLink, { throwIfNoEntry: false }) !== undefined;
  it.runIf(hasStoreLink)("accepts Store app links", () => {
    expect(resolveExecutableInPath(storeLink, {})).toBe(storeLink);
  });

  it("does not report an npm shim as a Windows program", () => {
    const originalPlatform = process.platform;
    const dir = mkdtempSync(join(tmpdir(), "summarize-run-env-"));
    writeFileSync(join(dir, "codex"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    writeFileSync(join(dir, "codex.cmd"), "@exit /b 0\r\n", { mode: 0o755 });
    Object.defineProperty(process, "platform", { value: "win32" });
    try {
      expect(resolveExecutableInPath("codex", { PATH: dir })).toBeNull();
      expect(resolveExecutableInPath("codex.cmd", { PATH: dir })).toBeNull();
      expect(resolveExecutableInPath(join(dir, "codex.cmd"), {})).toBeNull();
    } finally {
      Object.defineProperty(process, "platform", { value: originalPlatform });
    }
  });

  it("detects uvx from either UVX_PATH or PATH", () => {
    const uvx = makeBin("uvx");
    expect(hasUvxCli({ UVX_PATH: "/custom/uvx" })).toBe(true);
    expect(hasUvxCli({ PATH: uvx.dir })).toBe(true);
    expect(hasUvxCli({ PATH: "" })).toBe(false);
  });

  it("probes runnable commands by spawning them", async () => {
    await expect(
      canSpawnCommand({
        command: process.execPath,
        args: ["--version"],
        env: process.env as Record<string, string | undefined>,
      }),
    ).resolves.toBe(true);
    await expect(
      canSpawnCommand({
        command: "definitely-missing-summarize-binary",
        args: ["--help"],
        env: process.env as Record<string, string | undefined>,
      }),
    ).resolves.toBe(false);
  });

  it("parses cli model ids and provider args", () => {
    expect(parseCliUserModelId("cli/codex/gpt-5.2")).toEqual({
      provider: "codex",
      model: "gpt-5.2",
    });
    expect(parseCliUserModelId("cli/gemini")).toEqual({
      provider: "gemini",
      model: null,
    });
    expect(parseCliUserModelId("cli/openclaw/main")).toEqual({
      provider: "openclaw",
      model: "main",
    });
    expect(parseCliUserModelId("cli/opencode/openai/gpt-5.4")).toEqual({
      provider: "opencode",
      model: "openai/gpt-5.4",
    });
    expect(parseCliUserModelId("cli/agy")).toEqual({
      provider: "agy",
      model: null,
    });
    expect(parseCliUserModelId("cli/pi/openai/gpt-5.4")).toEqual({
      provider: "pi",
      model: "openai/gpt-5.4",
    });
    expect(parseCliUserModelId("cli/devin/swe-2-max")).toEqual({
      provider: "devin",
      model: "swe-2-max",
    });
    expect(parseCliUserModelId("cli/grok/grok-4.6")).toEqual({
      provider: "grok",
      model: "grok-4.6",
    });
    expect(parseCliUserModelId("cli/grok")).toEqual({
      provider: "grok",
      model: null,
    });
    expect(parseCliProviderArg("  AGENT ")).toBe("agent");
    expect(parseCliProviderArg(" openclaw ")).toBe("openclaw");
    expect(parseCliProviderArg(" opencode ")).toBe("opencode");
    expect(parseCliProviderArg(" agy ")).toBe("agy");
    expect(parseCliProviderArg(" pi ")).toBe("pi");
    expect(parseCliProviderArg(" devin ")).toBe("devin");
    expect(parseCliProviderArg(" Grok ")).toBe("grok");
  });

  it("detects OpenCode availability from PATH and respects cli.enabled", () => {
    const opencode = makeBin("opencode");
    const pathEnv = opencode.dir;

    expect(resolveCliAvailability({ env: { PATH: pathEnv }, config: null }).opencode).toBe(true);
    expect(
      resolveCliAvailability({
        env: { PATH: pathEnv },
        config: { cli: { enabled: ["claude"] } },
      }).opencode,
    ).toBe(false);
  });

  it("rejects invalid cli providers and model ids", () => {
    expect(() => parseCliProviderArg("nope")).toThrow(/Unsupported --cli/);
    expect(() => parseCliUserModelId("cli/nope/test")).toThrow(/Invalid CLI model id/);
  });

  it("parses boolean environment values", () => {
    expect(parseBooleanEnv(" true ")).toBe(true);
    expect(parseBooleanEnv("OFF")).toBe(false);
    expect(parseBooleanEnv("")).toBeNull();
    expect(parseBooleanEnv(undefined)).toBeNull();
    expect(parseBooleanEnv("maybe")).toBeNull();
  });
});
