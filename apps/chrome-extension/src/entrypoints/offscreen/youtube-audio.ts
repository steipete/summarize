import { fetchDownload } from "@steipete/summarize-core/content/download";
import { resolveYoutubeAudioWithAndroidVr } from "@steipete/summarize-core/content/youtube";
import { SabrStream } from "googlevideo/sabr-stream";
import { buildSabrFormat, EnabledTrackTypes } from "googlevideo/utils";
import type { BrowserYoutubeMediaContext } from "../background/youtube-media";
import type { CapturedYoutubeSabrRequest } from "../background/youtube-sabr-capture";

const MAX_BROWSER_AUDIO_BYTES = 128 * 1024 * 1024;
const YOUTUBE_AUDIO_FETCH_TIMEOUT_MS = 120_000;
const RANGE_ATTEMPTS = 3;

export type DownloadedYoutubeAudio = {
  bytes: Uint8Array;
  mimeType: string;
  mediaSource: "sabr" | "player" | "android-vr";
};

export type ResolvedYoutubeDirectAudio = {
  contentLength: number | null;
  mediaSource: "player" | "android-vr";
  mimeType: string;
  url: string;
};

export async function downloadYoutubeAudio({
  context,
  capturedSabr,
  ignoreContextDirect = false,
  fetchTimeoutMs = YOUTUBE_AUDIO_FETCH_TIMEOUT_MS,
}: {
  context: BrowserYoutubeMediaContext;
  capturedSabr: CapturedYoutubeSabrRequest | null;
  ignoreContextDirect?: boolean;
  fetchTimeoutMs?: number;
}): Promise<DownloadedYoutubeAudio> {
  let directError: unknown;
  try {
    return await downloadViaDirectAudio(context, ignoreContextDirect, fetchTimeoutMs);
  } catch (error) {
    directError = error;
  }

  if (context.sabr && capturedSabr) {
    try {
      return await downloadViaSabr(context, capturedSabr);
    } catch (sabrError) {
      throw new Error(
        `Direct YouTube audio failed: ${errorMessage(directError)} SABR failed: ${errorMessage(sabrError)}`,
      );
    }
  }

  throw directError ?? new Error("Captured YouTube SABR media is unavailable.");
}

function errorMessage(error: unknown): string {
  // The decoder can include a signed playback URL in an HTTP error.
  return (error instanceof Error ? error.message : String(error)).replace(
    /https?:\/\/\S+/gi,
    "[…]",
  );
}

export function youtubeFallbackError(direct: unknown, buffered: unknown): Error {
  const first = errorMessage(direct);
  const last = errorMessage(buffered);
  return new Error(
    first === last
      ? first
      : `Direct audio streaming failed: ${first} Buffered fallback failed: ${last}`,
  );
}

export async function resolveYoutubeDirectAudio(
  context: BrowserYoutubeMediaContext,
  { ignoreContextDirect = false }: { ignoreContextDirect?: boolean } = {},
): Promise<ResolvedYoutubeDirectAudio> {
  const media =
    (!ignoreContextDirect ? context.directAudio : null) ??
    (await resolveYoutubeAudioWithAndroidVr({
      fetchImpl: fetch,
      videoId: context.videoId,
      apiKey: context.apiKey,
      visitorData: context.visitorData,
      originalUrl: context.url,
      preferredMimeTypes: ["audio/mp4", "audio/webm"],
    }));
  return {
    contentLength: media.contentLength,
    mediaSource:
      !ignoreContextDirect && context.directAudio ? context.directAudio.resolver : "android-vr",
    mimeType: media.mimeType,
    url: media.url,
  };
}

async function downloadViaDirectAudio(
  context: BrowserYoutubeMediaContext,
  ignoreContextDirect: boolean,
  fetchTimeoutMs: number,
): Promise<DownloadedYoutubeAudio> {
  const media = await resolveYoutubeDirectAudio(context, { ignoreContextDirect });
  let bytes: Uint8Array;
  if (media.contentLength && media.contentLength > 0) {
    bytes = await downloadYoutubeBytesWithRanges({
      url: media.url,
      contentLength: media.contentLength,
      fetchTimeoutMs,
    });
  } else {
    const response = await fetchDownload((signal) => fetch(media.url, { signal }), {
      idleMs: fetchTimeoutMs,
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw new Error(`YouTube audio download failed (${response.status}).`);
    }
    bytes = await readResponseWithLimit(response, MAX_BROWSER_AUDIO_BYTES);
  }
  return {
    bytes,
    mimeType: media.mimeType,
    mediaSource: media.mediaSource,
  };
}

export async function downloadYoutubeBytesWithRanges({
  url,
  contentLength,
  fetchImpl = fetch,
  fetchTimeoutMs = YOUTUBE_AUDIO_FETCH_TIMEOUT_MS,
}: {
  url: string;
  contentLength: number;
  fetchImpl?: typeof fetch;
  fetchTimeoutMs?: number;
}): Promise<Uint8Array> {
  if (!Number.isSafeInteger(contentLength) || contentLength <= 0) {
    throw new Error("YouTube audio content length is invalid.");
  }
  if (contentLength > MAX_BROWSER_AUDIO_BYTES) {
    throw new Error("YouTube audio is too large for local browser transcription.");
  }

  const end = contentLength - 1;
  let lastError: unknown;
  for (let attempt = 0; attempt < RANGE_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetchDownload(
        (signal) =>
          fetchImpl(url, {
            credentials: "omit",
            headers: { Range: `bytes=0-${end}` },
            signal,
          }),
        { idleMs: fetchTimeoutMs },
      );
      if (response.status !== 206 && response.status !== 200) {
        void response.body?.cancel().catch(() => {});
        throw new Error(`HTTP ${response.status}`);
      }
      const bytes = await readResponseWithLimit(response, contentLength);
      if (bytes.byteLength !== contentLength) {
        throw new Error(`expected ${contentLength} bytes, received ${bytes.byteLength}`);
      }
      return bytes;
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") throw error;
      lastError = error;
      if (attempt + 1 < RANGE_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, 150 * 2 ** attempt));
      }
    }
  }
  throw new Error(
    `YouTube ranged audio download failed for bytes 0-${end}: ${errorMessage(lastError)}`,
  );
}

async function downloadViaSabr(
  context: BrowserYoutubeMediaContext,
  captured: CapturedYoutubeSabrRequest,
): Promise<DownloadedYoutubeAudio> {
  const sabr = context.sabr;
  if (!sabr) throw new Error("SABR player configuration is unavailable.");
  const audioFormat = sabr.formats
    .filter((format) => format.mimeType.toLowerCase().startsWith("audio/"))
    .sort((left, right) => right.bitrate - left.bitrate)[0];
  if (!audioFormat) throw new Error("The active YouTube player has no SABR audio format.");

  const formats = sabr.formats.map((format) =>
    buildSabrFormat({
      itag: format.itag,
      lastModified: format.lastModified,
      xtags: format.xtags,
      mimeType: format.mimeType,
      audioQuality: format.audioQuality,
      bitrate: format.bitrate,
      averageBitrate: format.averageBitrate,
      audioTrack: format.audioTrackId ? { id: format.audioTrackId } : undefined,
      approxDurationMs: format.approxDurationMs,
      contentLength: format.contentLength,
      isDrc: false,
    }),
  );
  const selected = formats.find((format) => format.itag === audioFormat.itag);
  if (!selected) throw new Error("The selected SABR audio format is unavailable.");

  const stream = new SabrStream({
    videoId: context.videoId,
    fetchFunction: (input, init) => fetch(input, { ...init, credentials: "include" }),
    serverAbrStreamingUrl: captured.url || sabr.serverAbrStreamingUrl,
    videoPlaybackUstreamerConfig: sabr.videoPlaybackUstreamerConfig,
    clientInfo: {
      clientName: sabr.clientName,
      clientVersion: sabr.clientVersion,
    },
    poToken: captured.poToken ?? undefined,
    formats,
  });
  try {
    const { audioStream } = stream.start({
      audioFormat: selected,
      enabledTrackTypes: EnabledTrackTypes.AUDIO_ONLY,
      maxRetries: 2,
      stallDetectionMs: 20_000,
      isPostLiveDvr: false,
    });
    return {
      bytes: await readStreamWithLimit(audioStream, MAX_BROWSER_AUDIO_BYTES),
      mimeType: audioFormat.mimeType,
      mediaSource: "sabr",
    };
  } catch (error) {
    await stream.abort().catch(() => {});
    throw error;
  }
}

async function readResponseWithLimit(response: Response, maxBytes: number): Promise<Uint8Array> {
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    await response.body?.cancel().catch(() => {});
    throw new Error("YouTube audio is too large for local browser transcription.");
  }
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > maxBytes) {
      throw new Error("YouTube audio is too large for local browser transcription.");
    }
    return bytes;
  }
  return await readStreamWithLimit(response.body, maxBytes);
}

async function readStreamWithLimit(
  stream: ReadableStream<ArrayBufferView>,
  maxBytes: number,
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error("YouTube audio is too large for local browser transcription.");
    }
    chunks.push(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
  }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}
