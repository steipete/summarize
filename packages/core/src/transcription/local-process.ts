import { signalTrackedProcess, spawnTracked, type SpawnTrackedOptions } from "../processes.js";
import { spawnWindowsTranscriber } from "./windows-transcriber.js";

// A wrapper may print only the finished transcript, even for hours of audio.
export function localIdleTimeoutMs(env: NodeJS.ProcessEnv = process.env): number | undefined {
  const ms = Number(env.SUMMARIZE_LOCAL_TRANSCRIPTION_IDLE_TIMEOUT_MS);
  // Node turns oversized delays into 1 ms.
  return Number.isInteger(ms) && ms > 0 && ms <= 2_147_483_647 ? ms : undefined;
}

export function spawnLocalProcess(
  command: string,
  args: string[],
  { idleMs, ...options }: SpawnTrackedOptions & { idleMs?: number },
) {
  const { proc, handle, groupExit } =
    process.platform === "win32" && (idleMs || options.captureOutput !== false)
      ? spawnWindowsTranscriber(command, args, options, idleMs)
      : spawnTracked(command, args, options);
  const completed = new Promise<number | null>((resolve, reject) => {
    let timeoutError: Error | undefined;
    const timer = idleMs
      ? setTimeout(() => {
          timeoutError = new Error(`timed out after ${idleMs}ms without output`);
          signalTrackedProcess(proc, "SIGKILL");
          // Release inherited pipes even if the worker is no longer reachable.
          proc.stdout?.destroy();
          proc.stderr?.destroy();
        }, idleMs)
      : undefined;
    const activity = () => {
      if (!timeoutError) timer?.refresh();
    };
    proc.stdout?.on("data", activity);
    proc.stderr?.on("data", activity);

    // A successful wrapper can hand off to a worker that inherits the pipes.
    // Keep reading until close. Failed wrappers must leave no workers behind.
    proc.on("exit", (code) => {
      if (code !== 0 && !timeoutError) signalTrackedProcess(proc, "SIGKILL");
    });
    // For stdout-based commands, close means all transcript data has arrived.
    if (proc.pid && process.platform !== "win32" && !options.waitForGroup) {
      proc.prependOnceListener("close", (code) => {
        if (code === 0 && !timeoutError) signalTrackedProcess(proc, "SIGKILL");
      });
    }
    proc.on("error", (error) => {
      clearTimeout(timer);
      reject(timeoutError ?? error);
    });
    proc.on("close", (code) => {
      const finish = () => {
        clearTimeout(timer);
        if (timeoutError) reject(timeoutError);
        else resolve(code);
      };
      if (groupExit) void groupExit.then(finish, reject);
      else finish();
    });
  });
  return { proc, handle, completed };
}
