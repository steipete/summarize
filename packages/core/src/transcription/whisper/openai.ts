import { resolveOpenAiTranscription } from "../../openai/base-url.js";
import { MAX_OPENAI_UPLOAD_BYTES, TRANSCRIPTION_TIMEOUT_MS } from "./constants.js";
import { ensureWhisperFilenameExtension, readErrorDetail, toArrayBuffer } from "./utils.js";

export async function transcribeWithOpenAi(
  bytes: Uint8Array,
  mediaType: string,
  filename: string | null,
  apiKey: string,
  options?: {
    baseUrl?: string | null;
    env?: Record<string, string | undefined>;
  },
): Promise<string | null> {
  if (bytes.byteLength > MAX_OPENAI_UPLOAD_BYTES) {
    throw new Error("OpenAI transcription upload exceeds 25 MB");
  }
  const { baseUrl, model } = resolveOpenAiTranscription({
    explicitBaseUrl: options?.baseUrl,
    env: options?.env,
  });
  const form = new FormData();
  const safeName = ensureWhisperFilenameExtension(filename?.trim() || "media", mediaType);
  form.append("file", new Blob([toArrayBuffer(bytes)], { type: mediaType }), safeName);
  form.append("model", model);
  // --language selects summary output. Leave input languages to speech detection.
  const response = await globalThis.fetch(`${baseUrl}/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(TRANSCRIPTION_TIMEOUT_MS),
  });
  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new Error(
      `OpenAI transcription failed (${response.status})${detail ? `: ${detail}` : ""}`,
    );
  }
  const payload = (await response.json()) as { text?: unknown };
  if (typeof payload?.text !== "string")
    throw new Error("OpenAI transcription response is missing text");
  return payload.text.trim() || null;
}
