import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const created = vi.hoisted(() => [] as string[]);

vi.mock("../packages/core/src/transcription/whisper/ffmpeg.js", () => ({
  isFfmpegAvailable: async () => true,
  runFfmpegTranscodeToWav: async ({ outputPath }: { outputPath: string }) => {
    created.push(outputPath);
    await fs.writeFile(outputPath, "partial");
    throw new Error("ffmpeg failed");
  },
}));

import { transcribeWithOnnxCliFile } from "../packages/core/src/transcription/onnx-cli.js";

const directories: string[] = [];

afterEach(async () => {
  created.splice(0);
  await Promise.all(
    directories.splice(0).map((path) => fs.rm(path, { recursive: true, force: true })),
  );
});

describe("onnx wav cleanup", () => {
  it("deletes the partial wav when ffmpeg fails", async () => {
    const root = await fs.mkdtemp(join(tmpdir(), "onnx-cleanup-"));
    directories.push(root);
    const modelDir = join(root, "cache", "parakeet");
    await fs.mkdir(modelDir, { recursive: true });
    await fs.writeFile(join(modelDir, "model.onnx"), "model");
    await fs.writeFile(join(modelDir, "vocab.txt"), "vocabulary");
    const input = join(root, "input.mp3");
    await fs.writeFile(input, "audio");

    const result = await transcribeWithOnnxCliFile({
      model: "parakeet",
      filePath: input,
      mediaType: "audio/mpeg",
      env: {
        SUMMARIZE_ONNX_CACHE_DIR: join(root, "cache"),
        SUMMARIZE_ONNX_PARAKEET_CMD: JSON.stringify([
          process.execPath,
          "-e",
          "process.stdout.write('ok')",
        ]),
      },
    });

    expect(result.text).toBe("ok");
    expect(created).toHaveLength(1);
    await expect(fs.stat(created[0] ?? "")).rejects.toThrow();
  });
});
