import { openAsBlob } from "node:fs";
import { basename } from "node:path";
import { OPENROUTER_ATTRIBUTION_HEADERS } from "../../openai/base-url.js";
import { TRANSCRIPTION_TIMEOUT_MS } from "./constants.js";
import { resolveOpenRouterTranscriptionModel } from "./provider-setup.js";
import type { TranscriptionSegment } from "./types.js";
import { ensureWhisperFilenameExtension, readErrorDetail, toArrayBuffer } from "./utils.js";

type Env = Record<string, string | undefined>;

const OPENROUTER_TRANSCRIPT_BASE_URL = "https://openrouter.ai/api/v1";
export const MAX_OPENROUTER_UPLOAD_BYTES = 25 * 1024 * 1024;

function supportsVerboseJsonFormat(model: string): boolean {
  const normalized = model.trim().toLowerCase();
  return (
    !normalized.includes("gpt-4o-transcribe") && !normalized.includes("gpt-4o-mini-transcribe")
  );
}

export type OpenRouterTranscriptionResult = {
  text: string | null;
  segments: TranscriptionSegment[] | null;
};

type OpenRouterTranscriptionOptions = {
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  env?: Env;
  model?: string | null;
  timeoutMs?: number;
};

export async function transcribeWithOpenRouter(
  bytes: Uint8Array,
  mediaType: string,
  filename: string | null,
  apiKey: string,
  options: OpenRouterTranscriptionOptions = {},
): Promise<OpenRouterTranscriptionResult> {
  const providedName = filename?.trim() ? filename.trim() : "media";
  const safeName = ensureWhisperFilenameExtension(providedName, mediaType);
  const blob = new Blob([toArrayBuffer(bytes)], { type: normalizeMediaType(mediaType) });
  return await transcribeOpenRouterBlob(blob, safeName, apiKey, options);
}

export async function transcribeFileWithOpenRouter({
  filePath,
  mediaType,
  filename,
  apiKey,
  ...options
}: {
  filePath: string;
  mediaType: string;
  filename?: string | null;
  apiKey: string;
} & OpenRouterTranscriptionOptions): Promise<OpenRouterTranscriptionResult> {
  const providedName = filename?.trim() || basename(filePath) || "media";
  const safeName = ensureWhisperFilenameExtension(providedName, mediaType);
  const blob = await openAsBlob(filePath, { type: normalizeMediaType(mediaType) });
  return await transcribeOpenRouterBlob(blob, safeName, apiKey, options);
}

async function transcribeOpenRouterBlob(
  fileBlob: Blob,
  safeName: string,
  apiKey: string,
  {
    fetchImpl = globalThis.fetch,
    baseUrl = OPENROUTER_TRANSCRIPT_BASE_URL,
    env,
    model,
    timeoutMs = TRANSCRIPTION_TIMEOUT_MS,
  }: OpenRouterTranscriptionOptions,
): Promise<OpenRouterTranscriptionResult> {
  if (fileBlob.size > MAX_OPENROUTER_UPLOAD_BYTES) {
    throw new Error(
      `OpenRouter transcription upload exceeds 25 MB limit (${fileBlob.size} bytes); chunk media before uploading`,
    );
  }
  const url = `${baseUrl.replace(/\/+$/, "")}/audio/transcriptions`;
  const resolvedModel = model?.trim() || resolveOpenRouterTranscriptionModel(env);
  const preferredFormat = supportsVerboseJsonFormat(resolvedModel) ? "verbose_json" : "json";

  const postWithFormat = async (responseFormat: "verbose_json" | "json") => {
    const form = new FormData();
    form.append("file", fileBlob, safeName);
    form.append("model", resolvedModel);
    form.append("response_format", responseFormat);

    return await fetchImpl(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        ...OPENROUTER_ATTRIBUTION_HEADERS,
      },
      body: form,
      signal: AbortSignal.timeout(timeoutMs),
    });
  };

  let response = await postWithFormat(preferredFormat);
  if (!response.ok) {
    const detail = await readErrorDetail(response);
    if (
      preferredFormat === "verbose_json" &&
      response.status === 400 &&
      detail &&
      /verbose_json|response_format/i.test(detail)
    ) {
      response = await postWithFormat("json");
      if (!response.ok) {
        const retryDetail = await readErrorDetail(response);
        throw new Error(
          `OpenRouter transcription failed (${response.status})${retryDetail ? `: ${retryDetail}` : ""}`,
        );
      }
    } else {
      throw new Error(
        `OpenRouter transcription failed (${response.status})${detail ? `: ${detail}` : ""}`,
      );
    }
  }

  const payload = await response.json().catch(() => null);
  return parseOpenRouterTranscriptionResponse(payload);
}

export function parseOpenRouterTranscriptionResponse(
  payload: unknown,
): OpenRouterTranscriptionResult {
  if (!payload || typeof payload !== "object") return { text: null, segments: null };
  const record = payload as { text?: unknown; segments?: unknown };
  const rawSegments = Array.isArray(record.segments)
    ? record.segments
        .map(parseOpenRouterSegment)
        .filter((segment): segment is TranscriptionSegment => segment !== null)
    : [];
  const rawText = typeof record.text === "string" ? record.text.trim() : "";
  const text =
    rawText.length > 0
      ? rawText
      : rawSegments.length > 0
        ? rawSegments
            .map((segment) => segment.text)
            .join(" ")
            .trim() || null
        : null;
  return { text, segments: rawSegments.length > 0 ? rawSegments : null };
}

function parseOpenRouterSegment(value: unknown): TranscriptionSegment | null {
  if (!value || typeof value !== "object") return null;
  const seg = value as Record<string, unknown>;
  const text = typeof seg.text === "string" ? seg.text.replace(/\s+/g, " ").trim() : "";
  const startMs = secondsToMs(seg.start);
  const endMs = secondsToMs(seg.end);
  if (!text || startMs == null) return null;
  const speaker = typeof seg.speaker === "string" ? seg.speaker.trim() || null : null;
  return speaker ? { startMs, endMs, text, speaker } : { startMs, endMs, text };
}

function secondsToMs(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.round(value * 1000)
    : null;
}

function normalizeMediaType(value: string): string {
  return value.trim() || "application/octet-stream";
}
