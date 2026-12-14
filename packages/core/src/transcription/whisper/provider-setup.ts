type Env = Record<string, string | undefined>;

export const DEFAULT_GEMINI_TRANSCRIPTION_MODEL = "gemini-2.5-flash";
export const GEMINI_TRANSCRIPTION_MODEL_ENV = "SUMMARIZE_GEMINI_TRANSCRIPTION_MODEL";
export const DEFAULT_DEEPGRAM_TRANSCRIPTION_MODEL = "nova-3";
export const DEEPGRAM_TRANSCRIPTION_MODEL_ENV = "SUMMARIZE_DEEPGRAM_TRANSCRIPTION_MODEL";
export const DEFAULT_OPENROUTER_TRANSCRIPTION_MODEL = "openai/whisper-large-v3-turbo";
export const OPENROUTER_TRANSCRIPTION_ENV = "SUMMARIZE_OPENROUTER_TRANSCRIPTION";
export const OPENROUTER_TRANSCRIPTION_MODEL_ENV = "SUMMARIZE_OPENROUTER_TRANSCRIPTION_MODEL";
export const TRANSCRIPTION_PROVIDER_ENV_LIST = [
  "GROQ_API_KEY",
  "ASSEMBLYAI_API_KEY",
  "GEMINI_API_KEY",
  "OPENAI_API_KEY",
  "FAL_KEY",
  "DEEPGRAM_API_KEY",
] as const;
export const TRANSCRIPTION_PROVIDER_ENV_LABEL =
  "GROQ_API_KEY, ASSEMBLYAI_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY, FAL_KEY, or DEEPGRAM_API_KEY";

export function normalizeApiKey(raw: string | null | undefined): string | null {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  return trimmed.length > 0 ? trimmed : null;
}

export function resolveGeminiApiKey({
  env,
  geminiApiKey,
}: {
  env?: Env;
  geminiApiKey?: string | null;
}): string | null {
  const explicit = normalizeApiKey(geminiApiKey);
  if (explicit) return explicit;
  const source = env ?? process.env;
  return (
    normalizeApiKey(source.GEMINI_API_KEY) ??
    normalizeApiKey(source.GOOGLE_GENERATIVE_AI_API_KEY) ??
    normalizeApiKey(source.GOOGLE_API_KEY)
  );
}

export function resolveGroqApiKey({
  env,
  groqApiKey,
}: {
  env?: Env;
  groqApiKey?: string | null;
}): string | null {
  const explicit = normalizeApiKey(groqApiKey);
  if (explicit) return explicit;
  const source = env ?? process.env;
  return normalizeApiKey(source.GROQ_API_KEY);
}

export function resolveAssemblyAiApiKey({
  env,
  assemblyaiApiKey,
}: {
  env?: Env;
  assemblyaiApiKey?: string | null;
}): string | null {
  const explicit = normalizeApiKey(assemblyaiApiKey);
  if (explicit) return explicit;
  const source = env ?? process.env;
  return normalizeApiKey(source.ASSEMBLYAI_API_KEY);
}

export function resolveDeepgramApiKey({
  env,
  deepgramApiKey,
}: {
  env?: Env;
  deepgramApiKey?: string | null;
}): string | null {
  const explicit = normalizeApiKey(deepgramApiKey);
  if (explicit) return explicit;
  const source = env ?? process.env;
  return normalizeApiKey(source.DEEPGRAM_API_KEY);
}

export function resolveElevenLabsApiKey({
  env,
  elevenlabsApiKey,
}: {
  env?: Env;
  elevenlabsApiKey?: string | null;
}): string | null {
  const explicit = normalizeApiKey(elevenlabsApiKey);
  if (explicit) return explicit;
  const source = env ?? process.env;
  return normalizeApiKey(source.ELEVENLABS_API_KEY);
}

export function resolveOpenAiTranscriptionApiKey({
  env,
  openaiApiKey,
}: {
  env?: Env;
  openaiApiKey?: string | null;
}): string | null {
  const explicit = normalizeApiKey(openaiApiKey);
  if (explicit) return explicit;
  const source = env ?? process.env;
  return normalizeApiKey(source.OPENAI_API_KEY);
}

export function resolveFalApiKey({
  env,
  falApiKey,
}: {
  env?: Env;
  falApiKey?: string | null;
}): string | null {
  const explicit = normalizeApiKey(falApiKey);
  if (explicit) return explicit;
  const source = env ?? process.env;
  return normalizeApiKey(source.FAL_KEY);
}

export function resolveGeminiTranscriptionModel(env?: Env): string {
  const source = env ?? process.env;
  return source[GEMINI_TRANSCRIPTION_MODEL_ENV]?.trim() || DEFAULT_GEMINI_TRANSCRIPTION_MODEL;
}

export function resolveDeepgramTranscriptionModel(env?: Env): string {
  const source = env ?? process.env;
  return source[DEEPGRAM_TRANSCRIPTION_MODEL_ENV]?.trim() || DEFAULT_DEEPGRAM_TRANSCRIPTION_MODEL;
}

export function isOpenRouterTranscriptionEnabled(env?: Env): boolean {
  const source = env ?? process.env;
  if (normalizeApiKey(source[OPENROUTER_TRANSCRIPTION_MODEL_ENV])) return true;
  const raw = normalizeApiKey(source[OPENROUTER_TRANSCRIPTION_ENV]);
  if (!raw) return false;
  return /^(?:1|true|yes|on)$/i.test(raw);
}

export function resolveOpenRouterTranscriptionApiKey({
  env,
  openrouterApiKey,
}: {
  env?: Env;
  openrouterApiKey?: string | null;
}): string | null {
  const explicit = normalizeApiKey(openrouterApiKey);
  if (explicit) return explicit;
  const source = env ?? process.env;
  if (!isOpenRouterTranscriptionEnabled(source)) return null;
  return normalizeApiKey(source.OPENROUTER_API_KEY);
}

export function resolveOpenRouterTranscriptionModel(env?: Env): string {
  const source = env ?? process.env;
  return (
    source[OPENROUTER_TRANSCRIPTION_MODEL_ENV]?.trim() || DEFAULT_OPENROUTER_TRANSCRIPTION_MODEL
  );
}

export function buildMissingTranscriptionProviderMessage(): string {
  return `No transcription providers available (install whisper-cpp or set ${TRANSCRIPTION_PROVIDER_ENV_LABEL})`;
}

export function buildMissingTranscriptionProviderNote(): string {
  return `Missing transcription provider (install whisper-cpp or set ${TRANSCRIPTION_PROVIDER_ENV_LIST.join("/")})`;
}
