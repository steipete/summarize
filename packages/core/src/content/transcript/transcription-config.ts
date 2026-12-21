export type TranscriptionConfig = {
  env?: Record<string, string | undefined>;
  groqApiKey: string | null;
  assemblyaiApiKey: string | null;
  deepgramApiKey: string | null;
  elevenlabsApiKey: string | null;
  geminiApiKey: string | null;
  openaiApiKey: string | null;
  falApiKey: string | null;
  geminiModel: string | null;
  remoteMediaMaxBytes: number | null;
};

type TranscriptionConfigInput = Partial<Omit<TranscriptionConfig, "remoteMediaMaxBytes">> & {
  transcription?: Partial<TranscriptionConfig> | null;
  remoteMediaMaxBytes?: number | string | null;
};

export const REMOTE_MEDIA_MAX_BYTES_ENV = "SUMMARIZE_REMOTE_MEDIA_MAX_BYTES";

function normalizeKey(raw: string | null | undefined): string | null {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  return trimmed.length > 0 ? trimmed : null;
}

export function normalizeRemoteMediaMaxBytes(
  raw: number | string | null | undefined,
): number | null {
  if (raw == null) return null;

  const parsed = typeof raw === "number" ? raw : Number(raw.trim());
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export function resolveTranscriptionConfig(input: TranscriptionConfigInput): TranscriptionConfig {
  const fromObject = input.transcription ?? null;
  const env = fromObject?.env ?? input.env;
  const source = env ?? process.env;
  const key = (name: Extract<keyof TranscriptionConfig, `${string}ApiKey`>) =>
    normalizeKey(fromObject?.[name] ?? input[name]);
  return {
    env,
    groqApiKey: key("groqApiKey") ?? normalizeKey(source.GROQ_API_KEY),
    assemblyaiApiKey: key("assemblyaiApiKey") ?? normalizeKey(source.ASSEMBLYAI_API_KEY),
    deepgramApiKey: key("deepgramApiKey") ?? normalizeKey(source.DEEPGRAM_API_KEY),
    elevenlabsApiKey: key("elevenlabsApiKey") ?? normalizeKey(source.ELEVENLABS_API_KEY),
    geminiApiKey:
      key("geminiApiKey") ??
      normalizeKey(source.GEMINI_API_KEY) ??
      normalizeKey(source.GOOGLE_GENERATIVE_AI_API_KEY) ??
      normalizeKey(source.GOOGLE_API_KEY),
    openaiApiKey: key("openaiApiKey") ?? normalizeKey(source.OPENAI_API_KEY),
    falApiKey: key("falApiKey") ?? normalizeKey(source.FAL_KEY),
    geminiModel: normalizeKey(fromObject?.geminiModel ?? input.geminiModel),
    remoteMediaMaxBytes: normalizeRemoteMediaMaxBytes(
      fromObject?.remoteMediaMaxBytes ??
        input.remoteMediaMaxBytes ??
        env?.[REMOTE_MEDIA_MAX_BYTES_ENV],
    ),
  };
}
