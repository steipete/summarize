import { randomUUID } from "node:crypto";
import { createWriteStream, promises as fs } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { signalTrackedProcess, spawnTracked } from "../processes.js";
import { TRANSCRIPTION_TIMEOUT_MS } from "./whisper/constants.js";
import { isFfmpegAvailable, runFfmpegTranscodeToWav } from "./whisper/ffmpeg.js";
import type { WhisperProgressEvent, WhisperTranscriptionResult } from "./whisper/types.js";
import { wrapError } from "./whisper/utils.js";

export type OnnxModelId = "parakeet" | "canary";

type Env = Record<string, string | undefined>;

export function resolvePreferredOnnxModel(env: Env = process.env): OnnxModelId | null {
  const raw = env.SUMMARIZE_TRANSCRIBER?.trim().toLowerCase() ?? "";
  if (raw === "parakeet" || raw === "canary") return raw;
  if (raw && raw !== "auto") return null;
  if (resolveOnnxCommand("parakeet", env)) return "parakeet";
  if (resolveOnnxCommand("canary", env)) return "canary";
  return null;
}

export function isOnnxCliConfigured(model: OnnxModelId, env: Env = process.env): boolean {
  return resolveOnnxCommand(model, env) !== null;
}

const COMMAND_ENV_VAR: Record<OnnxModelId, string> = {
  parakeet: "SUMMARIZE_ONNX_PARAKEET_CMD",
  canary: "SUMMARIZE_ONNX_CANARY_CMD",
};

const MODEL_REPOS: Record<OnnxModelId, string> = {
  parakeet: "istupakov/parakeet-tdt-0.6b-v3-onnx",
  canary: "istupakov/canary-1b-v2-onnx",
};

export function resolveOnnxCommand(model: OnnxModelId, env: Env = process.env): string | null {
  const raw = env[COMMAND_ENV_VAR[model]]?.trim();
  return raw || null;
}

type ModelArtifacts = { modelDir: string; modelPath: string; vocabPath: string };

type CommandTemplate =
  | { kind: "argv"; argvTemplate: string[] }
  | { kind: "shell"; commandTemplate: string };

function parseCommandTemplate(raw: string): CommandTemplate {
  const trimmed = raw.trim();
  if (trimmed.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (
        Array.isArray(parsed) &&
        parsed.length > 0 &&
        parsed.every((v) => typeof v === "string" && v.trim().length > 0)
      ) {
        return { kind: "argv", argvTemplate: parsed };
      }
    } catch {
      // fall through to shell mode
    }
  }
  return { kind: "shell", commandTemplate: trimmed };
}

function shellEscape(value: string): string {
  if (process.platform === "win32") {
    // Best-effort: quote for cmd.exe-ish shells.
    return `"${value.replaceAll('"', '""')}"`;
  }
  // POSIX shell-safe single-quote escaping.
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

function buildCommand(template: CommandTemplate, inputPath: string, artifacts: ModelArtifacts) {
  const quote = template.kind === "shell" ? shellEscape : (value: string) => value;
  const input = quote(inputPath);
  const replacements = [
    ["{input}", input],
    ["{model_dir}", quote(artifacts.modelDir)],
    ["{model}", quote(artifacts.modelPath)],
    ["{vocab}", quote(artifacts.vocabPath)],
  ];
  const expand = (value: string) => {
    for (const [needle, replacement] of replacements) {
      value = value.replaceAll(needle, replacement);
    }
    return value;
  };
  if (template.kind === "shell") {
    const command = expand(template.commandTemplate);
    return {
      command: template.commandTemplate.includes("{input}") ? command : `${command} ${input}`,
      args: [],
      shell: true,
    };
  }

  const [command, ...args] = template.argvTemplate.map(expand);
  if (!template.argvTemplate.some((arg) => arg.includes("{input}"))) args.push(input);
  return { command, args, shell: false };
}

function resolveCacheDir(env: Env) {
  const override = env.SUMMARIZE_ONNX_CACHE_DIR?.trim();
  if (override) return override;
  const base = env.XDG_CACHE_HOME?.trim() || join(homedir(), ".cache");
  return join(base, "summarize", "onnx");
}

async function downloadFile(url: string, destination: string, timeoutMs: number) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw new Error(
      `download failed (${response.status}): ${response.statusText || "unknown error"}`,
    );
  }

  // `fetch` Response.body is typed as DOM `ReadableStream` but Node's `Readable.fromWeb` expects
  // `node:stream/web`'s `ReadableStream` (which includes async-iterator helpers). Runtime is fine.
  const body = response.body as unknown as NodeReadableStream;
  const temporaryPath = `${destination}.${randomUUID()}.tmp`;
  try {
    await pipeline(Readable.fromWeb(body), createWriteStream(temporaryPath, { flags: "wx" }));
    await fs.rename(temporaryPath, destination);
  } finally {
    await fs.rm(temporaryPath, { force: true }).catch(() => {});
  }
}

async function ensureModelArtifactsDownloaded({
  model,
  notes,
  env,
  timeoutMs,
}: {
  model: OnnxModelId;
  notes: string[];
  env: Env;
  timeoutMs: number;
}): Promise<ModelArtifacts> {
  const cacheDir = resolveCacheDir(env);
  const modelDir = join(cacheDir, model);
  await fs.mkdir(modelDir, { recursive: true });
  const mirrorOverride = env.SUMMARIZE_ONNX_MODEL_BASE_URL?.trim()?.replace(/\/$/, "") || null;

  let downloaded = false;
  const baseUrl = mirrorOverride || `https://huggingface.co/${MODEL_REPOS[model]}/resolve/main`;
  for (const file of ["model.onnx", "vocab.txt"]) {
    const targetPath = join(modelDir, file);
    const exists = await fs
      .stat(targetPath)
      .then(() => true)
      .catch(() => false);
    if (exists) continue;

    const url = `${baseUrl}/${file}`;
    await downloadFile(url, targetPath, timeoutMs);
    downloaded = true;
  }

  if (downloaded) {
    notes.push(`Downloaded ${model} ONNX files to ${modelDir}`);
  }

  return {
    modelDir,
    modelPath: join(modelDir, "model.onnx"),
    vocabPath: join(modelDir, "vocab.txt"),
  };
}

async function ensureWavInput({
  filePath,
  mediaType,
  notes,
}: {
  filePath: string;
  mediaType: string;
  notes: string[];
}): Promise<{ path: string; cleanup: (() => Promise<void>) | null }> {
  const lower = mediaType.toLowerCase();
  if (lower.includes("wav")) {
    return { path: filePath, cleanup: null };
  }

  const ffmpegAvailable = await isFfmpegAvailable();
  if (!ffmpegAvailable) {
    notes.push("ONNX transcriber: proceeding without ffmpeg transcode (input not WAV)");
    return { path: filePath, cleanup: null };
  }

  const outputPath = join(tmpdir(), `summarize-onnx-${randomUUID()}.wav`);
  try {
    await runFfmpegTranscodeToWav({ inputPath: filePath, outputPath });
    notes.push("ONNX transcriber: transcoded media to 16kHz WAV via ffmpeg");
    return {
      path: outputPath,
      cleanup: async () => {
        await fs.unlink(outputPath).catch(() => {});
      },
    };
  } catch (error) {
    await fs.unlink(outputPath).catch(() => {});
    notes.push(
      `ONNX transcriber: ffmpeg transcode to WAV failed (${wrapError("ffmpeg", error).message}); using original input`,
    );
    return { path: filePath, cleanup: null };
  }
}

export async function transcribeWithOnnxCli({
  model,
  bytes,
  mediaType,
  filename,
  totalDurationSeconds = null,
  onProgress = null,
  env = process.env,
  timeoutMs = TRANSCRIPTION_TIMEOUT_MS,
}: {
  model: OnnxModelId;
  bytes: Uint8Array;
  mediaType: string;
  filename: string | null;
  totalDurationSeconds?: number | null;
  onProgress?: ((event: WhisperProgressEvent) => void) | null;
  env?: Env;
  timeoutMs?: number;
}): Promise<WhisperTranscriptionResult> {
  const nameHint = filename?.trim() || "media";
  const baseName = basename(nameHint).replaceAll("/", "_").replaceAll("\\", "_").trim() || "media";
  const safeName = extname(baseName) ? baseName : `${baseName}${extname(nameHint) || ".bin"}`;
  const tempFile = join(tmpdir(), `summarize-onnx-${randomUUID()}-${safeName}`);
  try {
    await fs.writeFile(tempFile, bytes);
    return await transcribeWithOnnxCliFile({
      model,
      filePath: tempFile,
      mediaType,
      totalDurationSeconds,
      onProgress,
      env,
      timeoutMs,
    });
  } finally {
    await fs.unlink(tempFile).catch(() => {});
  }
}

export async function transcribeWithOnnxCliFile({
  model,
  filePath,
  mediaType,
  totalDurationSeconds = null,
  onProgress = null,
  env = process.env,
  timeoutMs = TRANSCRIPTION_TIMEOUT_MS,
}: {
  model: OnnxModelId;
  filePath: string;
  mediaType: string;
  totalDurationSeconds?: number | null;
  onProgress?: ((event: WhisperProgressEvent) => void) | null;
  env?: Env;
  timeoutMs?: number;
}): Promise<WhisperTranscriptionResult> {
  const notes: string[] = [];
  const commandTemplate = resolveOnnxCommand(model, env);
  const provider = model === "parakeet" ? "onnx-parakeet" : "onnx-canary";

  if (!commandTemplate) {
    return {
      text: null,
      provider,
      error: new Error(
        `${provider}: command not configured (set ${COMMAND_ENV_VAR[model]} to a CLI that emits text from WAV audio)`,
      ),
      notes,
    };
  }

  let artifacts: ModelArtifacts;
  try {
    artifacts = await ensureModelArtifactsDownloaded({ model, notes, env, timeoutMs });
  } catch (error) {
    return {
      text: null,
      provider,
      error: wrapError(`${provider} model download failed`, error),
      notes,
    };
  }

  const wavInput = await ensureWavInput({ filePath, mediaType, notes });
  const { command, args, shell } = buildCommand(
    parseCommandTemplate(commandTemplate),
    wavInput.path,
    artifacts,
  );

  return new Promise<WhisperTranscriptionResult>((resolve) => {
    onProgress?.({
      partIndex: null,
      parts: null,
      processedDurationSeconds: null,
      totalDurationSeconds,
    });

    const { proc } = spawnTracked(command, args, {
      ...(shell ? { shell } : {}),
      stdio: ["ignore", "pipe", "pipe"],
      label: provider,
      kind: provider,
    });
    let timedOut = false;
    const timer = setTimeout(
      () => {
        timedOut = true;
        signalTrackedProcess(proc, "SIGKILL");
      },
      Math.max(1, timeoutMs),
    );
    let stdout = "";
    let stderr = "";
    proc.stdout?.setEncoding("utf8");
    proc.stdout?.on("data", (chunk: string) => {
      if (stdout.length > 256_000) return;
      stdout += chunk;
    });
    proc.stderr?.setEncoding("utf8");
    proc.stderr?.on("data", (chunk: string) => {
      if (stderr.length > 16_000) return;
      stderr += chunk;
    });
    proc.on("error", (error) => {
      clearTimeout(timer);
      if (wavInput.cleanup) {
        void wavInput.cleanup();
      }
      resolve({
        text: null,
        provider,
        error: timedOut
          ? new Error(`${provider} timed out after ${timeoutMs}ms`)
          : wrapError(`${provider} failed`, error),
        notes,
      });
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      void (async () => {
        if (wavInput.cleanup) await wavInput.cleanup();

        if (timedOut) {
          resolve({
            text: null,
            provider,
            error: new Error(`${provider} timed out after ${timeoutMs}ms`),
            notes,
          });
          return;
        }

        if (code !== 0) {
          resolve({
            text: null,
            provider,
            error: new Error(
              `${provider} failed (${code ?? "unknown"}): ${stderr.trim() || "unknown error"}`,
            ),
            notes,
          });
          return;
        }

        const trimmed = stdout.trim();
        if (!trimmed) {
          resolve({
            text: null,
            provider,
            error: new Error(`${provider} returned empty text`),
            notes,
          });
          return;
        }

        resolve({ text: trimmed, provider, error: null, notes });
      })();
    });
  });
}
