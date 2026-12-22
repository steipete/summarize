import type { MessageDescriptor } from "@steipete/summarize-core/localization";
import type { BrowserMediaTranscription } from "../offscreen/media-transcription";

export type TranscriptionFailure = { ok: false; error: string; localized?: MessageDescriptor };
export type TranscriptionSuccess = BrowserMediaTranscription & { ok: true };
type Progress = (status: string) => void;
const TIMEOUT_MS = 15 * 60 * 1000;

export function createTranscriptionChannel<Result>(channel: "browser-media" | "youtube-local") {
  const callbacks = new Map<string, Progress>();
  const source = channel === "browser-media" ? "browser media" : "YouTube";
  let started = false;

  function listen() {
    if (started) return;
    started = true;
    chrome.runtime.onMessage.addListener((message: unknown) => {
      if (!message || typeof message !== "object") return;
      const { type, requestId, status } = message as {
        type?: unknown;
        requestId?: unknown;
        status?: unknown;
      };
      if (
        type === `${channel}:progress` &&
        typeof requestId === "string" &&
        typeof status === "string"
      ) {
        callbacks.get(requestId)?.(status);
      }
    });
  }

  async function transcribe(
    payload: Record<string, unknown>,
    onStatus?: Progress | null,
  ): Promise<Result | undefined> {
    const requestId = crypto.randomUUID();
    if (onStatus) callbacks.set(requestId, onStatus);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        chrome.runtime.sendMessage({
          ...payload,
          target: "offscreen",
          type: `${channel}:transcribe`,
          requestId,
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`Local ${source} transcription timed out.`)),
            TIMEOUT_MS,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
      callbacks.delete(requestId);
    }
  }

  return { listen, transcribe };
}
