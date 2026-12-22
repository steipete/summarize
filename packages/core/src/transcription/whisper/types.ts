export type TranscriptionProvider =
  | "groq"
  | "assemblyai"
  | "elevenlabs"
  | "gemini"
  | "openai"
  | "fal"
  | "deepgram"
  | "whisper.cpp"
  | "onnx-parakeet"
  | "onnx-canary";

export type DiarizationProvider = "elevenlabs";
export type DiarizationPreference = "auto" | DiarizationProvider;

// Older JavaScript callers can still pass a retired provider. Never route it to another service.
export function assertDiarizationPreference(value: unknown): void {
  if (value != null && value !== "auto" && value !== "elevenlabs") {
    throw new Error("Unsupported diarization provider. Use ElevenLabs (auto or elevenlabs).");
  }
}

export type TranscriptionSegment = {
  startMs: number;
  endMs?: number | null;
  text: string;
  speaker?: string | null;
};

export type WhisperTranscriptionResult = {
  text: string | null;
  provider: TranscriptionProvider | null;
  error: Error | null;
  notes: string[];
  segments?: TranscriptionSegment[] | null;
};

export type WhisperProgressEvent = {
  /** 1-based segment index (only when chunked via ffmpeg). */
  partIndex: number | null;
  /** Total number of segments (only when chunked via ffmpeg). */
  parts: number | null;
  /** Best-effort processed duration of the source media. */
  processedDurationSeconds: number | null;
  /** Best-effort total duration of the source media. */
  totalDurationSeconds: number | null;
};
