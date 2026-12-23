import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signalTrackedProcess, spawnTracked } from "../../processes.js";
import {
  DISABLE_LOCAL_WHISPER_CPP_ENV,
  TRANSCRIPTION_TIMEOUT_MS,
  WHISPER_CPP_BINARY_ENV,
  WHISPER_CPP_MODEL_PATH_ENV,
} from "./constants.js";
import {
  isFfmpegAvailable,
  runFfmpegTranscodeToMp3,
  runFfmpegTranscodeToMp3Lenient,
} from "./ffmpeg.js";
import type { WhisperProgressEvent, WhisperTranscriptionResult } from "./types.js";
import { wrapError } from "./utils.js";

export async function isWhisperCppReady(
  env?: Record<string, string | undefined>,
): Promise<boolean> {
  if (!isWhisperCppEnabled(env)) return false;
  const model = await resolveWhisperCppModelPath(env);
  return Boolean(model) && (await isWhisperCliAvailable(env));
}

export async function resolveWhisperCppModelNameForDisplay(
  env?: Record<string, string | undefined>,
): Promise<string | null> {
  const modelPath = await resolveWhisperCppModelPath(env);
  return modelPath ? resolveWhisperCppModelLabelFromPath(modelPath) : null;
}

export async function transcribeWithWhisperCppFile({
  filePath,
  mediaType,
  totalDurationSeconds,
  onProgress,
  env,
  timeoutMs = TRANSCRIPTION_TIMEOUT_MS,
}: {
  filePath: string;
  mediaType: string;
  totalDurationSeconds: number | null;
  onProgress?: ((event: WhisperProgressEvent) => void) | null;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
}): Promise<WhisperTranscriptionResult> {
  const notes: string[] = [];
  const modelPath = await resolveWhisperCppModelPath(env);
  if (!modelPath) {
    return {
      text: null,
      provider: null,
      error: new Error("whisper.cpp model not found (set SUMMARIZE_WHISPER_CPP_MODEL_PATH)"),
      notes,
    };
  }

  const canUseDirectly = isWhisperCppSupportedMediaType(mediaType);
  if (!canUseDirectly && !(await isFfmpegAvailable())) {
    return {
      text: null,
      provider: "whisper.cpp",
      error: new Error(
        `whisper.cpp supports only flac/mp3/ogg/wav (mediaType=${mediaType}); install ffmpeg to transcode`,
      ),
      notes,
    };
  }
  const mp3Path = canUseDirectly
    ? null
    : join(tmpdir(), `summarize-whisper-cpp-${randomUUID()}.mp3`);
  try {
    if (mp3Path) {
      try {
        await runFfmpegTranscodeToMp3({ inputPath: filePath, outputPath: mp3Path });
        notes.push("whisper.cpp: transcoded media to MP3 via ffmpeg");
      } catch (error) {
        await runFfmpegTranscodeToMp3Lenient({
          inputPath: filePath,
          outputPath: mp3Path,
        });
        notes.push("whisper.cpp: transcoded media to MP3 via ffmpeg (lenient)");
        notes.push(`whisper.cpp: strict transcode failed: ${wrapError("ffmpeg", error).message}`);
      }
      onProgress?.({
        partIndex: null,
        parts: null,
        processedDurationSeconds: null,
        totalDurationSeconds,
      });
    }

    const outputBase = join(tmpdir(), `summarize-whisper-cpp-out-${randomUUID()}`);
    const outputTxt = `${outputBase}.txt`;

    const args = [
      "--model",
      modelPath,
      "--language",
      "auto",
      // Prevent one bad long-form window from seeding cascading repetition in later windows.
      "-mc",
      "0",
      // Timestamp tokens let Whisper resume at segment boundaries instead of dropping words.
      "--no-prints",
      "--print-progress",
      "--output-txt",
      "--output-file",
      outputBase,
      mp3Path ?? filePath,
    ];

    try {
      await new Promise<void>((resolve, reject) => {
        const { proc, handle } = spawnTracked(resolveWhisperCppBinary(env), args, {
          env: { ...process.env, ...env },
          stdio: ["ignore", "ignore", "pipe"],
          label: "whisper.cpp",
          kind: "whisper.cpp",
        });
        let timedOut = false;
        let settled = false;
        const timer = setTimeout(
          () => {
            timedOut = true;
            signalTrackedProcess(proc, "SIGKILL");
          },
          Math.max(1, timeoutMs),
        );
        const settle = (fn: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          fn();
        };
        let stderr = "";
        proc.stderr?.setEncoding("utf8");
        let lastProgressPercent = -1;
        proc.stderr?.on("data", (chunk: string) => {
          if (stderr.length <= 8192) {
            stderr += chunk;
          }

          const lines = chunk.split(/\r?\n/);
          for (const line of lines) {
            const match = line.match(/progress\s*=\s*(\d{1,3})%/i);
            if (!match) continue;
            const pct = Math.min(100, Number(match[1]));
            if (pct === lastProgressPercent) continue;
            lastProgressPercent = pct;
            handle?.setProgress(pct, "transcribing");
            const processed =
              typeof totalDurationSeconds === "number" && totalDurationSeconds > 0
                ? (totalDurationSeconds * pct) / 100
                : null;
            onProgress?.({
              partIndex: null,
              parts: null,
              processedDurationSeconds: processed,
              totalDurationSeconds,
            });
          }
        });
        proc.on("error", (error) => {
          settle(() =>
            reject(timedOut ? new Error(`whisper.cpp timed out after ${timeoutMs}ms`) : error),
          );
        });
        proc.on("close", (code) => {
          settle(() => {
            if (timedOut) {
              reject(new Error(`whisper.cpp timed out after ${timeoutMs}ms`));
              return;
            }
            if (code === 0) {
              resolve();
              return;
            }
            reject(new Error(`whisper.cpp failed (${code ?? "unknown"}): ${stderr.trim()}`));
          });
        });
      });
    } catch (error) {
      return {
        text: null,
        provider: "whisper.cpp",
        error: wrapError("whisper.cpp failed", error),
        notes,
      };
    }

    const raw = await fs.readFile(outputTxt, "utf8").catch(() => "");
    await fs.unlink(outputTxt).catch(() => {});
    const text = raw.trim();
    if (!text) {
      return {
        text: null,
        provider: "whisper.cpp",
        error: new Error("whisper.cpp returned empty text"),
        notes,
      };
    }
    notes.push(`whisper.cpp: model=${resolveWhisperCppModelLabelFromPath(modelPath)}`);
    return { text, provider: "whisper.cpp", error: null, notes };
  } finally {
    if (mp3Path) await fs.unlink(mp3Path).catch(() => {});
  }
}

function isWhisperCppEnabled(env?: Record<string, string | undefined>): boolean {
  const source = env ?? process.env;
  return (source[DISABLE_LOCAL_WHISPER_CPP_ENV] ?? "").trim() !== "1";
}

async function isWhisperCliAvailable(env?: Record<string, string | undefined>): Promise<boolean> {
  const bin = resolveWhisperCppBinary(env);
  return new Promise((resolve) => {
    const { proc } = spawnTracked(bin, ["--help"], {
      env: { ...process.env, ...env },
      stdio: ["ignore", "ignore", "ignore"],
      label: "whisper.cpp",
      kind: "whisper.cpp",
      captureOutput: false,
    });
    proc.on("error", () => resolve(false));
    proc.on("close", (code) => resolve(code === 0));
  });
}

function resolveWhisperCppBinary(env?: Record<string, string | undefined>): string {
  const source = env ?? process.env;
  const override = (source[WHISPER_CPP_BINARY_ENV] ?? "").trim();
  return override.length > 0 ? override : "whisper-cli";
}

async function resolveWhisperCppModelPath(
  env?: Record<string, string | undefined>,
): Promise<string | null> {
  const source = env ?? process.env;
  const override = (source[WHISPER_CPP_MODEL_PATH_ENV] ?? "").trim();
  const home = (source.HOME ?? source.USERPROFILE ?? "").trim();
  if (!override && !home) return null;
  const model =
    override || join(home, ".summarize", "cache", "whisper-cpp", "models", "ggml-base.bin");
  try {
    return (await fs.stat(model)).isFile() ? model : null;
  } catch {
    return null;
  }
}

function resolveWhisperCppModelLabelFromPath(modelPath: string): string {
  const base = modelPath.split("/").pop() ?? modelPath;
  let name = base
    .replace(/^ggml-/, "")
    .replace(/\.bin$/i, "")
    .replace(/\.en$/i, "");
  name = name.trim();
  return name.length > 0 ? name : base;
}

function isWhisperCppSupportedMediaType(mediaType: string): boolean {
  const type = mediaType.toLowerCase().split(";")[0]?.trim() ?? "";
  return (
    type === "audio/mpeg" ||
    type === "audio/mp3" ||
    type === "audio/mpga" ||
    type === "audio/ogg" ||
    type === "audio/oga" ||
    type === "application/ogg" ||
    type === "audio/flac" ||
    type === "audio/x-wav" ||
    type === "audio/wav"
  );
}
