import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { transcribeFileWithElevenLabsDiarization } from "./elevenlabs.js";
import { isFfmpegAvailable, runFfmpegTranscodeToMp3 } from "./ffmpeg.js";
import type { WhisperProgressEvent, WhisperTranscriptionResult } from "./types.js";
import { wrapError } from "./utils.js";

export const MISSING_DIARIZATION_KEY =
  "Speaker diarization with ElevenLabs requires ELEVENLABS_API_KEY";

const VIDEO_EXTENSIONS = new Set([
  ".3gp",
  ".avi",
  ".m4v",
  ".mkv",
  ".mov",
  ".mp4",
  ".mpeg",
  ".mpg",
  ".ogv",
  ".ts",
  ".webm",
]);

type MediaFile = { filePath: string; mediaType: string; filename: string | null };
type PreparedDiarizationMedia = MediaFile & {
  cleanupPath: string | null;
  note: string | null;
};

type DiarizationRequest = Omit<MediaFile, "filePath"> & {
  elevenlabsApiKey: string | null;
  totalDurationSeconds: number | null;
  onProgress?: ((event: WhisperProgressEvent) => void) | null;
};

export async function transcribeMediaFileWithDiarization({
  elevenlabsApiKey,
  totalDurationSeconds,
  onProgress,
  ...media
}: DiarizationRequest & { filePath: string }): Promise<WhisperTranscriptionResult> {
  if (!elevenlabsApiKey) {
    return {
      text: null,
      provider: null,
      error: new Error(MISSING_DIARIZATION_KEY),
      notes: [],
      segments: null,
    };
  }
  onProgress?.({
    partIndex: null,
    parts: null,
    processedDurationSeconds: null,
    totalDurationSeconds,
  });
  const prepared = await prepareDiarizationMediaFile(media);
  const notes = prepared.note ? [prepared.note] : [];
  try {
    const result = await transcribeFileWithElevenLabsDiarization({
      filePath: prepared.filePath,
      mediaType: prepared.mediaType,
      filename: prepared.filename,
      apiKey: elevenlabsApiKey,
    });
    return { ...result, notes: [...notes, ...result.notes] };
  } catch (caught) {
    return {
      text: null,
      provider: "elevenlabs",
      error: wrapError("ElevenLabs diarization failed", caught),
      notes,
      segments: null,
    };
  } finally {
    if (prepared.cleanupPath) await fs.unlink(prepared.cleanupPath).catch(() => {});
  }
}

export async function transcribeMediaBytesWithDiarization({
  bytes,
  ...request
}: DiarizationRequest & { bytes: Uint8Array }): Promise<WhisperTranscriptionResult> {
  const tempPath = join(tmpdir(), `summarize-diarize-${randomUUID()}`);
  try {
    await fs.writeFile(tempPath, bytes);
    return await transcribeMediaFileWithDiarization({ ...request, filePath: tempPath });
  } finally {
    await fs.unlink(tempPath).catch(() => {});
  }
}

async function prepareDiarizationMediaFile({
  filePath,
  mediaType,
  filename,
}: MediaFile): Promise<PreparedDiarizationMedia> {
  const original = {
    filePath,
    mediaType,
    filename,
    cleanupPath: null,
    note: null,
  };
  if (!isVideoMedia(original)) return original;
  if (!(await isFfmpegAvailable())) {
    return {
      ...original,
      note: "Diarization: local audio extraction unavailable; uploading the original video",
    };
  }

  const bitrateKbps = 32;
  const audioPath = join(tmpdir(), `summarize-diarize-audio-${randomUUID()}.mp3`);
  let handedOff = false;
  try {
    await runFfmpegTranscodeToMp3({
      inputPath: filePath,
      outputPath: audioPath,
      bitrateKbps,
    });
    handedOff = true;
    return {
      filePath: audioPath,
      mediaType: "audio/mpeg",
      filename: "audio.mp3",
      cleanupPath: audioPath,
      note: `Diarization: extracted audio from video as mono 16 kHz ${bitrateKbps} kbps MP3`,
    };
  } catch (caught) {
    return {
      ...original,
      note: `Diarization: local audio extraction failed; uploading the original video: ${wrapError("ffmpeg", caught).message}`,
    };
  } finally {
    if (!handedOff) await fs.unlink(audioPath).catch(() => {});
  }
}

function isVideoMedia({ filePath, mediaType, filename }: MediaFile): boolean {
  const normalizedMediaType = mediaType.trim().toLowerCase();
  if (normalizedMediaType.startsWith("video/")) return true;
  if (normalizedMediaType.startsWith("audio/")) return false;
  return VIDEO_EXTENSIONS.has(extname(filename?.trim() || filePath).toLowerCase());
}
