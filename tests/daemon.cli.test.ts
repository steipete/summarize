import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseTestProgram } from "./helpers/cli-program.js";

const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  readDaemonConfig: vi.fn(),
  writeDaemonConfig: vi.fn(),
  runDaemonServer: vi.fn(),
  resolveCliEntrypointPathForService: vi.fn(),
  installLaunchAgent: vi.fn(),
  isLaunchAgentLoaded: vi.fn(),
  readLaunchAgentProgramArguments: vi.fn(),
  restartLaunchAgent: vi.fn(),
  uninstallLaunchAgent: vi.fn(),
  installSystemdService: vi.fn(),
  isSystemdServiceEnabled: vi.fn(),
  readSystemdServiceExecStart: vi.fn(),
  restartSystemdService: vi.fn(),
  uninstallSystemdService: vi.fn(),
  installScheduledTask: vi.fn(),
  isWindowsContainerEnvironment: vi.fn(),
  isScheduledTaskInstalled: vi.fn(),
  readScheduledTaskCommand: vi.fn(),
  restartScheduledTask: vi.fn(),
  uninstallScheduledTask: vi.fn(),
  installNativeMessagingHost: vi.fn(),
  isNativeMessagingHostInstalled: vi.fn(),
  uninstallNativeMessagingHost: vi.fn(),
}));

vi.mock("node:child_process", () => ({
  spawn: mocks.spawn,
}));

vi.mock("../src/daemon/config.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/daemon/config.js")>();
  return {
    ...actual,
    readDaemonConfig: mocks.readDaemonConfig,
    writeDaemonConfig: mocks.writeDaemonConfig,
  };
});

vi.mock("../src/daemon/server.js", () => ({
  runDaemonServer: mocks.runDaemonServer,
}));

vi.mock("../src/daemon/cli-entrypoint.js", () => ({
  resolveCliEntrypointPathForService: mocks.resolveCliEntrypointPathForService,
}));

vi.mock("../src/daemon/service-paths.js", () => ({
  resolveHomebrewServicePath: async (filePath: string) => filePath,
}));

vi.mock("../src/daemon/launchd.js", () => ({
  installLaunchAgent: mocks.installLaunchAgent,
  isLaunchAgentLoaded: mocks.isLaunchAgentLoaded,
  readLaunchAgentProgramArguments: mocks.readLaunchAgentProgramArguments,
  restartLaunchAgent: mocks.restartLaunchAgent,
  uninstallLaunchAgent: mocks.uninstallLaunchAgent,
  resolveDaemonLogPaths: () => ({
    logDir: "/tmp/.summarize/logs",
    stdoutPath: "/tmp/.summarize/logs/daemon.log",
    stderrPath: "/tmp/.summarize/logs/daemon.err.log",
  }),
}));

vi.mock("../src/daemon/systemd.js", () => ({
  installSystemdService: mocks.installSystemdService,
  isSystemdServiceEnabled: mocks.isSystemdServiceEnabled,
  readSystemdServiceExecStart: mocks.readSystemdServiceExecStart,
  restartSystemdService: mocks.restartSystemdService,
  uninstallSystemdService: mocks.uninstallSystemdService,
}));

vi.mock("../src/daemon/schtasks.js", () => ({
  installScheduledTask: mocks.installScheduledTask,
  isScheduledTaskInstalled: mocks.isScheduledTaskInstalled,
  readScheduledTaskCommand: mocks.readScheduledTaskCommand,
  restartScheduledTask: mocks.restartScheduledTask,
  uninstallScheduledTask: mocks.uninstallScheduledTask,
}));

vi.mock("../src/daemon/windows-container.js", () => ({
  isWindowsContainerEnvironment: mocks.isWindowsContainerEnvironment,
}));

vi.mock("../src/daemon/native-messaging-install.js", () => ({
  installNativeMessagingHost: mocks.installNativeMessagingHost,
  isNativeMessagingHostInstalled: mocks.isNativeMessagingHostInstalled,
  uninstallNativeMessagingHost: mocks.uninstallNativeMessagingHost,
}));

import { handleDaemonRequest } from "../src/daemon/cli.js";

describe("daemon cli", () => {
  const originalPath = process.env.PATH;
  const originalOpenAiKey = process.env.OPENAI_API_KEY;
  const originalHome = process.env.HOME;
  const originalPlatform = process.platform;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.PATH = "/usr/bin:/bin";
    process.env.OPENAI_API_KEY = "from-process";
    process.env.HOME = "/tmp/original-home";
    mocks.resolveCliEntrypointPathForService.mockResolvedValue("/usr/local/bin/summarize-cli.js");
    mocks.readLaunchAgentProgramArguments.mockResolvedValue(null);
    mocks.readSystemdServiceExecStart.mockResolvedValue(null);
    mocks.readScheduledTaskCommand.mockResolvedValue(null);
    mocks.isWindowsContainerEnvironment.mockReturnValue(false);
    mocks.installLaunchAgent.mockResolvedValue(undefined);
    mocks.installSystemdService.mockResolvedValue(undefined);
    mocks.installScheduledTask.mockResolvedValue(undefined);
    mocks.installNativeMessagingHost.mockResolvedValue({
      installed: true,
      manifestPath: "/tmp/native-host.json",
      launcherPath: "/tmp/native-host",
    });
    mocks.isNativeMessagingHostInstalled.mockResolvedValue(true);
    mocks.uninstallNativeMessagingHost.mockResolvedValue(undefined);
    mocks.spawn.mockReturnValue({ unref: vi.fn() });
  });

  afterEach(() => {
    if (originalPath === undefined) delete process.env.PATH;
    else process.env.PATH = originalPath;
    if (originalOpenAiKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalOpenAiKey;
    if (originalHome === undefined) delete process.env.HOME;
    else process.env.HOME = originalHome;
    Object.defineProperty(process, "platform", { value: originalPlatform });
  });

  it.each(["darwin", "linux", "win32"])(
    "localizes daemon status framing on %s without rewriting connection values",
    async (platform) => {
      Object.defineProperty(process, "platform", { value: platform });
      mocks.readDaemonConfig.mockResolvedValue({ token: "test-token", port: 9931 });
      mocks.isLaunchAgentLoaded.mockResolvedValue(true);
      mocks.isSystemdServiceEnabled.mockResolvedValue(true);
      mocks.isScheduledTaskInstalled.mockResolvedValue(true);
      const stdout = new PassThrough();
      let text = "";
      stdout.on("data", (chunk) => {
        text += chunk.toString();
      });
      await handleDaemonRequest({
        program: parseTestProgram("daemon", "status"),
        envForRun: { SUMMARIZE_LOCALE: "tr" },
        fetchImpl: vi.fn(async () => new Response("{}")) as typeof fetch,
        stdout,
        stderr: new PassThrough(),
      });
      expect(text).toContain("Chrome yerel mesajlaşma ana makinesi: kurulu");
      expect(text).toContain("Daemon: 127.0.0.1:9931 üzerinde çalışıyor");
      expect(text).toContain("Kimlik doğrulama: tamam");
      expect(text).toContain(
        platform === "darwin"
          ? "LaunchAgent: yüklendi"
          : platform === "linux"
            ? "systemd: etkin"
            : "Scheduled Task: kayıtlı",
      );
    },
  );

  it("skips task and native-host checks for a container with an unreachable daemon", async () => {
    Object.defineProperty(process, "platform", { value: "win32" });
    mocks.isWindowsContainerEnvironment.mockReturnValue(true);
    mocks.readDaemonConfig.mockResolvedValueOnce({ token: "sample", port: 9931 });
    const stdout = new PassThrough();
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error("offline"));
    vi.useFakeTimers();
    try {
      const request = handleDaemonRequest({
        program: parseTestProgram("daemon", "status"),
        envForRun: {},
        fetchImpl,
        stdout,
        stderr: new PassThrough(),
      });
      await vi.runAllTimersAsync();
      await request;
    } finally {
      vi.useRealTimers();
    }
    expect(mocks.isScheduledTaskInstalled).not.toHaveBeenCalled();
    expect(mocks.isNativeMessagingHostInstalled).not.toHaveBeenCalled();
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual(
      Array(5).fill("http://127.0.0.1:9931/health"),
    );
    expect(stdout.read().toString()).toBe(
      "Autostart: manual (Windows container mode; no Scheduled Task)\nDaemon: down\nAuth: failed\n",
    );
  });

  it("distinguishes a silent authentication probe from a rejected token", async () => {
    Object.defineProperty(process, "platform", { value: "linux" });
    mocks.readDaemonConfig.mockResolvedValueOnce({ token: "sample", port: 9931 });
    const stdout = new PassThrough();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response())
      .mockImplementation(() => new Promise(() => {}));
    vi.useFakeTimers();
    try {
      const request = handleDaemonRequest({
        program: parseTestProgram("daemon", "status"),
        envForRun: {},
        fetchImpl,
        stdout,
        stderr: new PassThrough(),
      });
      await vi.runAllTimersAsync();
      await request;
      expect(stdout.read().toString()).toContain("Daemon authentication timed out");
    } finally {
      vi.useRealTimers();
    }
  });

  it("prints the installed command before retrying restart authentication", async () => {
    Object.defineProperty(process, "platform", { value: "linux" });
    mocks.readDaemonConfig.mockResolvedValueOnce({ token: "sample", port: 9931 });
    mocks.isSystemdServiceEnabled.mockResolvedValueOnce(true);
    mocks.readSystemdServiceExecStart.mockResolvedValueOnce({
      programArguments: ["node", "/app dir/cli.js", "daemon", "run"],
      workingDirectory: "/app dir",
    });
    const stdout = new PassThrough();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response())
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response());
    vi.useFakeTimers();
    try {
      const request = handleDaemonRequest({
        program: parseTestProgram("daemon", "restart"),
        envForRun: {},
        fetchImpl,
        stdout,
        stderr: new PassThrough(),
      });
      await vi.advanceTimersByTimeAsync(8399);
      expect(stdout.read().toString()).toBe(
        'Daemon command: node "/app dir/cli.js" daemon run\nDaemon cwd: /app dir\n',
      );
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      await request;
      expect(fetchImpl).toHaveBeenCalledTimes(3);
      expect(stdout.read().toString()).toBe("OK: daemon restarted and authenticated.\n");
    } finally {
      vi.useRealTimers();
    }
  });

  it("applies daemon snapshot env to process.env for child processes on run (#99)", async () => {
    mocks.readDaemonConfig.mockResolvedValueOnce({
      token: "test-token",
      port: 8787,
      env: {
        PATH: "/opt/homebrew/bin:/usr/bin:/bin",
        OPENAI_API_KEY: "from-snapshot",
      },
    });
    mocks.runDaemonServer.mockResolvedValueOnce(undefined);

    const envForRun = {
      HOME: "/Users/peter",
      PATH: "/usr/bin:/bin",
      OPENAI_API_KEY: "from-run",
    };

    const handled = await handleDaemonRequest({
      program: parseTestProgram("daemon", "run"),
      envForRun,
      fetchImpl: fetch,
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    });

    expect(handled).toBe(true);
    expect(mocks.readDaemonConfig).toHaveBeenCalledWith({ env: envForRun });
    expect(mocks.runDaemonServer).toHaveBeenCalledWith({
      env: {
        HOME: "/Users/peter",
        PATH: "/opt/homebrew/bin:/usr/bin:/bin",
        OPENAI_API_KEY: "from-snapshot",
      },
      fetchImpl: fetch,
      config: expect.objectContaining({
        token: "test-token",
        tokens: ["test-token"],
        port: 8787,
        env: {
          PATH: "/opt/homebrew/bin:/usr/bin:/bin",
          OPENAI_API_KEY: "from-snapshot",
        },
      }),
    });

    expect(process.env.PATH).toBe("/opt/homebrew/bin:/usr/bin:/bin");
    expect(process.env.OPENAI_API_KEY).toBe("from-snapshot");
    expect(process.env.HOME).toBe("/tmp/original-home");
  });

  it("supports foreground run with explicit token and port without installed config", async () => {
    mocks.readDaemonConfig.mockResolvedValueOnce(null);
    mocks.runDaemonServer.mockResolvedValueOnce(undefined);

    const envForRun = {
      HOME: "/Users/peter",
      PATH: "/usr/bin:/bin",
      OPENAI_API_KEY: "from-run",
    };

    const handled = await handleDaemonRequest({
      program: parseTestProgram("daemon", "run", "--token", "dev-token-123456", "--port", "65535"),
      envForRun,
      fetchImpl: fetch,
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    });

    expect(handled).toBe(true);
    expect(mocks.runDaemonServer).toHaveBeenCalledWith({
      env: envForRun,
      fetchImpl: fetch,
      config: expect.objectContaining({
        version: 2,
        token: "dev-token-123456",
        tokens: ["dev-token-123456"],
        port: 65535,
        env: expect.objectContaining({
          PATH: "/usr/bin:/bin",
          OPENAI_API_KEY: "from-run",
        }),
      }),
    });
  });

  it("lets foreground run override port and add a temporary token", async () => {
    mocks.readDaemonConfig.mockResolvedValueOnce({
      version: 2,
      token: "installed-token-123456",
      tokens: ["installed-token-123456"],
      port: 8787,
      env: { PATH: "/opt/homebrew/bin:/usr/bin:/bin" },
      installedAt: "2026-01-01T00:00:00.000Z",
    });
    mocks.runDaemonServer.mockResolvedValueOnce(undefined);

    const envForRun = { HOME: "/Users/peter", PATH: "/usr/bin:/bin" };

    const handled = await handleDaemonRequest({
      program: parseTestProgram("daemon", "run", "--token=dev-token-123456", "--port=18787"),
      envForRun,
      fetchImpl: fetch,
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    });

    expect(handled).toBe(true);
    expect(mocks.runDaemonServer).toHaveBeenCalledWith({
      env: {
        HOME: "/Users/peter",
        PATH: "/opt/homebrew/bin:/usr/bin:/bin",
      },
      fetchImpl: fetch,
      config: expect.objectContaining({
        token: "dev-token-123456",
        tokens: ["installed-token-123456", "dev-token-123456"],
        port: 18787,
      }),
    });
  });

  it("appends a new daemon token on install instead of replacing existing tokens", async () => {
    mocks.readDaemonConfig.mockResolvedValueOnce({
      version: 2,
      token: "existing-token-1234",
      tokens: ["existing-token-1234"],
      port: 9931,
      env: {},
      installedAt: "2026-01-01T00:00:00.000Z",
    });
    mocks.writeDaemonConfig.mockResolvedValueOnce("/tmp/.summarize/daemon.json");

    const fetchMock = vi.fn<typeof fetch>(async () => new Response("{}"));
    const handled = await handleDaemonRequest({
      program: parseTestProgram("daemon", "install", "--token", "new-token-123456"),
      envForRun: { HOME: "/Users/peter" },
      fetchImpl: fetchMock,
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    });

    expect(handled).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "http://127.0.0.1:9931/health",
      expect.objectContaining({ method: "GET", signal: expect.any(AbortSignal) }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "http://127.0.0.1:9931/v1/ping",
      expect.objectContaining({
        headers: { Authorization: "Bearer new-token-123456" },
        signal: expect.any(AbortSignal),
      }),
    );
    expect(mocks.writeDaemonConfig).toHaveBeenCalledWith({
      env: { HOME: "/Users/peter" },
      config: expect.objectContaining({
        token: "existing-token-1234",
        tokens: ["existing-token-1234", "new-token-123456"],
        port: 9931,
      }),
    });
  });

  it("starts the daemon and prints container autostart instructions for Windows containers", async () => {
    Object.defineProperty(process, "platform", { value: "win32" });
    mocks.isWindowsContainerEnvironment.mockReturnValue(true);
    mocks.readDaemonConfig.mockResolvedValueOnce(null);
    mocks.writeDaemonConfig.mockResolvedValueOnce(
      "C:\\Users\\ContainerAdministrator\\.summarize\\daemon.json",
    );

    const stdout = new PassThrough();
    let text = "";
    stdout.on("data", (chunk) => {
      text += chunk.toString();
    });

    const fetchMock = vi.fn<typeof fetch>(async () => new Response("{}"));
    const handled = await handleDaemonRequest({
      program: parseTestProgram("daemon", "install", "--token", "new-token-123456"),
      envForRun: {
        USERPROFILE: "C:\\Users\\ContainerAdministrator",
        CONTAINER_SANDBOX_MOUNT_POINT: "C:\\ContainerMappedDirectories",
      },
      fetchImpl: fetchMock,
      stdout,
      stderr: new PassThrough(),
    });

    expect(handled).toBe(true);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "http://127.0.0.1:8787/health",
      "http://127.0.0.1:8787/v1/ping",
    ]);
    expect(mocks.installScheduledTask).not.toHaveBeenCalled();
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
    expect(mocks.spawn).toHaveBeenCalledWith(
      process.execPath,
      expect.arrayContaining(["daemon", "run"]),
      expect.objectContaining({
        detached: true,
        windowsHide: true,
      }),
    );
    expect(text).toContain("Windows container detected: skipped Scheduled Task registration.");
    expect(text).toContain("Daemon autostart is not available in Windows container mode.");
    expect(text).toContain(
      "Run `summarize daemon install --token <TOKEN>` each time the container starts",
    );
    expect(text).toContain("requires a packaged Windows native-host executable");
    expect(text).toContain("OK: daemon is running in this container session and authenticated.");
  });
});
