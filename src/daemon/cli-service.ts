import { spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { CliError } from "../locale.js";
import { resolveCliEntrypointPathForService } from "./cli-entrypoint.js";
import {
  installLaunchAgent,
  isLaunchAgentLoaded,
  readLaunchAgentProgramArguments,
  restartLaunchAgent,
  resolveDaemonLogPaths,
  uninstallLaunchAgent,
} from "./launchd.js";
import {
  installScheduledTask,
  isScheduledTaskInstalled,
  readScheduledTaskCommand,
  restartScheduledTask,
  uninstallScheduledTask,
} from "./schtasks.js";
import { resolveHomebrewServicePath } from "./service-paths.js";
import {
  installSystemdService,
  isSystemdServiceEnabled,
  readSystemdServiceExecStart,
  restartSystemdService,
  uninstallSystemdService,
} from "./systemd.js";

export type DaemonProgram = {
  programArguments: string[];
  workingDirectory?: string;
};

export function resolveDaemonService() {
  if (process.platform === "darwin") {
    return {
      label: "LaunchAgent",
      loadedText: "loaded",
      notLoadedText: "not_loaded",
      install: installLaunchAgent,
      uninstall: uninstallLaunchAgent,
      restart: restartLaunchAgent,
      isLoaded: isLaunchAgentLoaded,
      readCommand: readLaunchAgentProgramArguments,
    };
  }
  if (process.platform === "linux") {
    return {
      label: "systemd",
      loadedText: "enabled",
      notLoadedText: "disabled",
      install: installSystemdService,
      uninstall: uninstallSystemdService,
      restart: restartSystemdService,
      isLoaded: isSystemdServiceEnabled,
      readCommand: readSystemdServiceExecStart,
    };
  }
  if (process.platform === "win32") {
    return {
      label: "Scheduled Task",
      loadedText: "registered",
      notLoadedText: "missing",
      install: installScheduledTask,
      uninstall: uninstallScheduledTask,
      restart: restartScheduledTask,
      isLoaded: isScheduledTaskInstalled,
      readCommand: readScheduledTaskCommand,
    };
  }
  throw new CliError("service.unsupportedPlatform", { platform: process.platform });
}

function resolveRepoRootForDev(): string {
  const argv1 = process.argv[1];
  if (!argv1) throw new CliError("service.repoRootMissing");
  const normalized = path.resolve(argv1);
  const parts = normalized.split(path.sep);
  const srcIndex = parts.lastIndexOf("src");
  if (srcIndex === -1) throw new CliError("service.devRepoRequired");
  return parts.slice(0, srcIndex).join(path.sep);
}

export async function resolveDaemonProgramArguments({
  dev,
  subcommand = "run",
}: {
  dev: boolean;
  subcommand?: "run" | "native-host";
}): Promise<DaemonProgram> {
  const nodePath = await resolveHomebrewServicePath(process.execPath);
  if (!dev) {
    try {
      const cliEntrypointPath = await resolveCliEntrypointPathForService();
      return {
        programArguments: [nodePath, cliEntrypointPath, "daemon", subcommand],
        workingDirectory: undefined,
      };
    } catch (error) {
      const base = path.basename(nodePath).toLowerCase();
      if (base !== "node" && base !== "node.exe") {
        return {
          programArguments: [nodePath, "daemon", subcommand],
          workingDirectory: undefined,
        };
      }
      throw error;
    }
  }
  const repoRoot = resolveRepoRootForDev();
  const registerPath = path.join(repoRoot, "scripts", "register-typescript.mjs");
  await fs.access(registerPath);
  const devCliPath = path.join(repoRoot, "src", "cli.ts");
  await fs.access(devCliPath);
  return {
    programArguments: [nodePath, "--import", registerPath, devCliPath, "daemon", subcommand],
    workingDirectory: repoRoot,
  };
}

export function formatProgramArguments(args: string[]): string {
  return args
    .map((arg) => {
      if (!/[\s"]/g.test(arg)) return arg;
      return `"${arg.replace(/"/g, '\\"')}"`;
    })
    .join(" ");
}

export async function startDetachedContainerDaemon({
  env,
  programArguments,
  workingDirectory,
}: DaemonProgram & { env: Record<string, string | undefined> }): Promise<void> {
  const { logDir, stdoutPath, stderrPath } = resolveDaemonLogPaths(env);
  await fs.mkdir(logDir, { recursive: true });

  const stdoutFd = openSync(stdoutPath, "a");
  const stderrFd = openSync(stderrPath, "a");
  try {
    const child = spawn(programArguments[0] ?? process.execPath, programArguments.slice(1), {
      cwd: workingDirectory,
      detached: true,
      env: { ...process.env, ...env },
      stdio: ["ignore", stdoutFd, stderrFd],
      windowsHide: true,
    });
    child.unref();
  } finally {
    closeSync(stdoutFd);
    closeSync(stderrFd);
  }
}
