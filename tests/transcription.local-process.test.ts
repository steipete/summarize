import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
import { onlyZombieWorkers } from "../packages/core/src/linux-process-group.js";
import * as processes from "../packages/core/src/processes.js";
import { spawnLocalProcess } from "../packages/core/src/transcription/local-process.js";
import { transcribeWithOnnxCliFile } from "../packages/core/src/transcription/onnx-cli.js";
import {
  isWhisperCppReady,
  transcribeWithWhisperCppFile,
} from "../packages/core/src/transcription/whisper/whisper-cpp.js";
import * as windows from "../packages/core/src/transcription/windows-transcriber.js";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it.each(["onnx", "whisper.cpp"])("allows long silent and progressing %s runs", async (engine) => {
  const root = await fs.mkdtemp(join(tmpdir(), "local-progress-"));
  try {
    const model = join(root, "parakeet", "model.onnx");
    await fs.mkdir(join(root, "parakeet"));
    await fs.writeFile(model, "model");
    await fs.writeFile(join(root, "parakeet", "vocab.txt"), "vocab");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const signal = vi.spyOn(processes, "signalTrackedProcess").mockImplementation(() => {});
    const spawn = vi.spyOn(processes, "spawnTracked");
    vi.spyOn(windows, "spawnWindowsTranscriber").mockImplementation((cmd, args, options) =>
      processes.spawnTracked(cmd, args, options),
    );
    for (const idle of [undefined, "8640000000", "600000"]) {
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      const proc = Object.assign(new EventEmitter(), { stdout, stderr });
      spawn.mockClear().mockReturnValue({ proc: proc as ChildProcess, handle: null });
      const options = {
        filePath: join(root, "audio.wav"),
        mediaType: "audio/wav",
        totalDurationSeconds: idle ? 7200 : null,
        env: {
          SUMMARIZE_ONNX_CACHE_DIR: root,
          SUMMARIZE_ONNX_PARAKEET_CMD: "onnx",
          SUMMARIZE_WHISPER_CPP_MODEL_PATH: model,
          SUMMARIZE_LOCAL_TRANSCRIPTION_IDLE_TIMEOUT_MS: idle,
        },
      };
      const work =
        engine === "onnx"
          ? transcribeWithOnnxCliFile({ ...options, model: "parakeet" })
          : transcribeWithWhisperCppFile(options);
      await vi.waitFor(() => expect(spawn).toHaveBeenCalledOnce());

      if (idle === "600000") {
        for (const pct of [25, 50, 75, 100]) {
          await vi.advanceTimersByTimeAsync(6 * 60_000);
          if (engine === "onnx") stdout.write("ok ");
          else stderr.write(`progress = ${pct}%\n`);
        }
      } else {
        await vi.advanceTimersByTimeAsync(3 * 60 * 60_000);
        stdout.write("ok");
      }
      if (engine === "whisper.cpp") {
        const args = spawn.mock.calls[0][1];
        await fs.writeFile(`${args[args.indexOf("--output-file") + 1]}.txt`, "ok");
      }
      proc.emit("close", 0);
      expect((await work).text).toContain("ok");
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(signal).not.toHaveBeenCalled();
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

it("releases inherited pipes when a wrapper has already exited at timeout", async () => {
  vi.useFakeTimers();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const proc = Object.assign(new EventEmitter(), { stdout, stderr, exitCode: 0, signalCode: null });
  vi.spyOn(processes, "spawnTracked").mockReturnValue({ proc: proc as ChildProcess, handle: null });
  const { completed } = spawnLocalProcess("worker", [], { idleMs: 100 });
  proc.emit("exit", 0);
  vi.advanceTimersByTime(100);
  expect(stdout.destroyed).toBe(true);
  expect(stderr.destroyed).toBe(true);
  proc.emit("close", 0);
  await expect(completed).rejects.toThrow(/timed out/);
});

it("distinguishes unreaped Linux workers from a live transcription group", async () => {
  const root = await fs.mkdtemp(join(tmpdir(), "worker-states-"));
  try {
    const writeStat = async (pid: number, state: string, group: number) => {
      const dir = join(root, String(pid));
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(join(dir, "stat"), `${pid} (worker ) 1) ${state} 1 ${group} 0`);
    };
    await writeStat(24, "R", 10);
    expect(await onlyZombieWorkers(20, root)).toBe(false);
    await writeStat(25, "Z", 20);
    expect(await onlyZombieWorkers(20, root)).toBe(true);
    await writeStat(26, "S", 20);
    expect(await onlyZombieWorkers(20, root)).toBe(false);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

it("preserves direct untimed launches when the Windows supervisor is unavailable", () => {
  const spawn = vi.spyOn(processes, "spawnTracked");
  const failed = { proc: new EventEmitter() as ChildProcess, handle: null };
  const direct = {
    proc: Object.assign(new EventEmitter(), { pid: 42 }) as ChildProcess,
    handle: null,
  };
  spawn.mockReturnValueOnce(failed).mockReturnValueOnce(direct);
  expect(windows.spawnWindowsTranscriber("transcriber", ["input.wav"], {})).toBe(direct);
  expect(spawn).toHaveBeenLastCalledWith("transcriber", ["input.wav"], {});
  spawn.mockClear().mockReturnValueOnce(failed);
  expect(windows.spawnWindowsTranscriber("transcriber", ["input.wav"], {}, 100)).toBe(failed);
  expect(spawn).toHaveBeenCalledOnce();
});

it("allows a quiet first launch during the whisper.cpp readiness check", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const proc = new EventEmitter() as ChildProcess;
  const signal = vi.spyOn(processes, "signalTrackedProcess").mockImplementation(() => {});
  const spawn = vi.spyOn(processes, "spawnTracked").mockReturnValue({ proc, handle: null });
  const work = isWhisperCppReady({ SUMMARIZE_WHISPER_CPP_MODEL_PATH: process.execPath });
  await vi.waitFor(() => expect(spawn).toHaveBeenCalledOnce());
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  proc.emit("close", 0);
  expect(await work).toBe(true);
  expect(signal).not.toHaveBeenCalled();
});
