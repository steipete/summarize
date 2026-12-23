import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { transcribeWithOnnxCliFile } from "../packages/core/src/transcription/onnx-cli.js";

const directories: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    directories.splice(0).map((path) => fs.rm(path, { recursive: true, force: true })),
  );
});

async function workspace(): Promise<string> {
  const root = await fs.mkdtemp(join(tmpdir(), "onnx-deadline-"));
  directories.push(root);
  return root;
}

async function withWatchdog<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watchdog = new Promise<T>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("test watchdog")), ms);
  });
  try {
    return await Promise.race([work, watchdog]);
  } finally {
    clearTimeout(timer);
  }
}

describe("onnx transcription deadline", () => {
  it("stops a model download that never finishes", async () => {
    const root = await workspace();
    vi.spyOn(global, "fetch").mockImplementation((_input, init) => {
      return new Promise((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) return;
        if (signal.aborted) {
          reject(signal.reason);
          return;
        }
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    });
    const result = await withWatchdog(
      transcribeWithOnnxCliFile({
        model: "parakeet",
        filePath: join(root, "input.wav"),
        mediaType: "audio/wav",
        timeoutMs: 200,
        env: {
          SUMMARIZE_ONNX_CACHE_DIR: join(root, "cache"),
          SUMMARIZE_ONNX_MODEL_BASE_URL: "https://example.invalid/model",
          SUMMARIZE_ONNX_PARAKEET_CMD: JSON.stringify([process.execPath, "-e", "process.exit(0)"]),
        },
      }),
      2_000,
    );
    expect(result.error?.message).toMatch(/timeout|timed out|aborted/i);
  });

  it("stops a local ONNX process that never exits", async () => {
    const root = await workspace();
    const cacheDir = join(root, "cache");
    const modelDir = join(cacheDir, "parakeet");
    const pidFile = join(root, "pid");
    await fs.mkdir(modelDir, { recursive: true });
    await fs.writeFile(join(modelDir, "model.onnx"), "model");
    await fs.writeFile(join(modelDir, "vocab.txt"), "vocabulary");
    await fs.writeFile(join(root, "input.wav"), "audio");
    try {
      const result = await withWatchdog(
        transcribeWithOnnxCliFile({
          model: "parakeet",
          filePath: join(root, "input.wav"),
          mediaType: "audio/wav",
          timeoutMs: 200,
          env: {
            SUMMARIZE_ONNX_CACHE_DIR: cacheDir,
            SUMMARIZE_ONNX_PARAKEET_CMD: JSON.stringify([
              process.execPath,
              "-e",
              "require('node:fs').writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000);",
              pidFile,
            ]),
          },
        }),
        2_000,
      );
      expect(result.error?.message).toMatch(/timed out/i);
    } finally {
      const pid = Number(await fs.readFile(pidFile, "utf8").catch(() => ""));
      if (pid) {
        try {
          process.kill(pid);
        } catch {
          // The deadline already stopped the child.
        }
      }
    }
  });
});
