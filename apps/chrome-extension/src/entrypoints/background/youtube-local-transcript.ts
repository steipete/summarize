import { ensureOffscreenDocument } from "./browser-media";
import {
  createTranscriptionChannel,
  type TranscriptionSuccess,
  type TranscriptionFailure,
} from "./offscreen-transcription";
import { getYoutubeMediaContextInTab } from "./youtube-media";
import {
  getCapturedYoutubeSabrRequest,
  startYoutubeSabrRequestCapture,
} from "./youtube-sabr-capture";

export type BrowserYoutubeLocalTranscript =
  | (TranscriptionSuccess & {
      url: string;
      durationSeconds: number | null;
      mediaSource: "sabr" | "player" | "android-vr";
    })
  | TranscriptionFailure;

const youtube = createTranscriptionChannel<BrowserYoutubeLocalTranscript>("youtube-local");
export function startYoutubeLocalTranscriptionRuntime() {
  startYoutubeSabrRequestCapture();
  youtube.listen();
}

export async function transcribeYoutubeAudioInTab({
  tabId,
  maxChars,
  onStatus,
}: {
  tabId: number;
  maxChars: number;
  onStatus?: ((status: string) => void) | null;
}): Promise<BrowserYoutubeLocalTranscript> {
  try {
    onStatus?.("Resolving YouTube audio...");
    const context = await getYoutubeMediaContextInTab(tabId);
    if (!context) return { ok: false, error: "YouTube player media data is unavailable." };
    await ensureOffscreenDocument();
    const response = await youtube.transcribe(
      { context, capturedSabr: getCapturedYoutubeSabrRequest(tabId), maxChars },
      onStatus,
    );
    return response ?? { ok: false, error: "Local YouTube transcription returned no result." };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
