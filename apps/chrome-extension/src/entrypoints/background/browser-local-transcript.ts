import { isDirectMediaUrl } from "@steipete/summarize-core/content/url";
import { ensureOffscreenDocument, isBrowserMediaUrl } from "./browser-media";
import { getPrimaryMediaInfoInTab } from "./content-script-bridge";
import {
  createTranscriptionChannel,
  type TranscriptionSuccess,
  type TranscriptionFailure,
} from "./offscreen-transcription";

export type BrowserLocalMediaTranscript =
  | (TranscriptionSuccess & {
      durationSeconds: number | null;
      source: "direct" | "embedded";
      url: string;
    })
  | TranscriptionFailure;

const media = createTranscriptionChannel<TranscriptionSuccess | TranscriptionFailure>(
  "browser-media",
);

export async function transcribeBrowserMediaInTab({
  maxChars,
  onStatus,
  tabId,
  tabUrl,
}: {
  maxChars: number;
  onStatus?: ((status: string) => void) | null;
  tabId: number;
  tabUrl: string;
}): Promise<BrowserLocalMediaTranscript> {
  try {
    media.listen();
    onStatus?.("Resolving browser media...");
    const direct = isDirectMediaUrl(tabUrl);
    const inspected = direct ? null : await getPrimaryMediaInfoInTab(tabId);
    const mediaUrl = direct ? tabUrl : inspected?.ok ? inspected.mediaSrc : null;
    if (!mediaUrl || !isBrowserMediaUrl(mediaUrl)) {
      return {
        ok: false,
        error: inspected?.ok
          ? "The active media source is not fetchable outside the page."
          : (inspected?.error ?? "The direct media URL is not fetchable."),
      };
    }
    await ensureOffscreenDocument();
    const response = await media.transcribe(
      { credentials: "include", mediaUrl, maxChars },
      onStatus,
    );
    if (!response?.ok) {
      return {
        ok: false,
        error: response?.error ?? "Local browser media transcription returned no result.",
      };
    }
    return {
      ...response,
      durationSeconds:
        inspected?.ok && inspected.durationSeconds
          ? inspected.durationSeconds
          : response.diagnostics.durationSeconds,
      source: direct ? "direct" : "embedded",
      url: tabUrl,
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
