import type { SummarizeRequestBody } from "@steipete/summarize-core/runtime";
import { loadSummarizeConfig } from "../config.js";
import { resolveRunOverrides, type RunOverrides } from "../run/run-settings.js";
import { resolveSlideSettings, type SlideSettings } from "../slides/index.js";
import type { DaemonRequestedMode } from "./auto-mode.js";
import { type RouteContext, type ResolveToolPath, json, readJsonBody } from "./server-http.js";

export const SUMMARIZE_REQUEST_BODY_MAX_BYTES = 8_000_000;

export function parseDiagnostics(raw: unknown): { includeContent: boolean } {
  if (!raw || typeof raw !== "object") {
    return { includeContent: false };
  }
  const obj = raw as Record<string, unknown>;
  return { includeContent: Boolean(obj.includeContent) };
}

export function resolveHomeDir(env: Record<string, string | undefined>): string {
  const home = env.HOME?.trim() || env.USERPROFILE?.trim();
  if (!home) return process.cwd();
  return home;
}

function resolveRequestSlidesSettings({
  env,
  request,
  resolveToolPath,
}: {
  env: Record<string, string | undefined>;
  request: Record<string, unknown>;
  resolveToolPath: ResolveToolPath;
}): SlideSettings | null {
  const input = {
    slides: request.slides,
    slidesOcr: request.slidesOcr,
    // Clients may request slides, but only the daemon chooses the host output directory.
    slidesDir: ".summarize/slides",
    slidesSceneThreshold: request.slidesSceneThreshold,
    slidesSceneThresholdExplicit: typeof request.slidesSceneThreshold !== "undefined",
    slidesMax: request.slidesMax,
    slidesMinDuration: request.slidesMinDuration,
    cwd: resolveHomeDir(env),
  };
  const requestedSettings = resolveSlideSettings(input);
  if (!requestedSettings) return null;

  const defaults = loadSummarizeConfig({ env }).config?.slides;
  const effectiveInput = {
    ...input,
    slidesSceneThreshold: request.slidesSceneThreshold ?? defaults?.sceneThreshold,
    slidesSceneThresholdExplicit:
      input.slidesSceneThresholdExplicit || typeof defaults?.sceneThreshold === "number",
    slidesMax: request.slidesMax ?? defaults?.max,
    slidesMinDuration: request.slidesMinDuration ?? defaults?.minDuration,
  };
  const settings = defaults ? resolveSlideSettings(effectiveInput) : requestedSettings;
  if (!settings?.ocr || resolveToolPath("tesseract", env, "TESSERACT_PATH") !== null)
    return settings;
  return resolveSlideSettings({ ...effectiveInput, slidesOcr: false });
}

export type ParsedSummarizeRequest = {
  pageUrl: string;
  title: string | null;
  textContent: string;
  truncated: boolean;
  modelOverride: string | null;
  lengthRaw: string;
  languageRaw: string;
  promptOverride: string | null;
  noCache: boolean;
  extractOnly: boolean;
  mode: DaemonRequestedMode;
  maxCharacters: number | null;
  format: "text" | "markdown";
  overrides: RunOverrides;
  slidesSettings: SlideSettings | null;
  diagnostics: { includeContent: boolean };
  hasText: boolean;
};

export async function parseSummarizeRequest({
  req,
  res,
  cors,
  env,
  resolveToolPath,
}: RouteContext & {
  resolveToolPath: ResolveToolPath;
}): Promise<ParsedSummarizeRequest | null> {
  let body: unknown;
  try {
    body = await readJsonBody(req, SUMMARIZE_REQUEST_BODY_MAX_BYTES);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    json(res, 400, { ok: false, error: message }, cors);
    return null;
  }
  if (!body || typeof body !== "object") {
    json(res, 400, { ok: false, error: "invalid json" }, cors);
    return null;
  }

  const obj = body as Partial<SummarizeRequestBody> & Record<string, unknown>;
  const pageUrl = typeof obj.url === "string" ? obj.url.trim() : "";
  const title = typeof obj.title === "string" ? obj.title.trim() : null;
  const textContent = typeof obj.text === "string" ? obj.text : "";
  const truncated = Boolean(obj.truncated);
  const modelOverride = typeof obj.model === "string" ? obj.model.trim() : null;
  const lengthRaw = typeof obj.length === "string" ? obj.length.trim() : "";
  const languageRaw = typeof obj.language === "string" ? obj.language.trim() : "";
  const promptRaw = typeof obj.prompt === "string" ? obj.prompt : "";
  const promptOverride = promptRaw.trim() || null;
  const noCache = Boolean(obj.noCache);
  const extractOnly = Boolean(obj.extractOnly);
  const modeRaw = typeof obj.mode === "string" ? obj.mode.trim().toLowerCase() : "";
  const mode: DaemonRequestedMode =
    modeRaw === "url" ? "url" : modeRaw === "page" ? "page" : "auto";
  const maxCharactersCandidate =
    typeof obj.maxExtractCharacters === "number" && Number.isFinite(obj.maxExtractCharacters)
      ? obj.maxExtractCharacters
      : typeof obj.maxCharacters === "number" && Number.isFinite(obj.maxCharacters)
        ? obj.maxCharacters
        : null;
  const maxCharacters =
    maxCharactersCandidate && maxCharactersCandidate > 0 ? maxCharactersCandidate : null;
  const formatRaw = typeof obj.format === "string" ? obj.format.trim().toLowerCase() : "";
  const format: "text" | "markdown" =
    formatRaw === "markdown" || formatRaw === "md" ? "markdown" : "text";
  const overrides = resolveRunOverrides(obj);
  // A dropped speaker preference would silently start an unlabelled run.
  if (typeof obj.diarize === "string" && obj.diarize.trim() && !overrides.transcriptDiarization) {
    json(
      res,
      400,
      {
        ok: false,
        error:
          "Unsupported diarization provider. Use ElevenLabs (auto or elevenlabs) with ELEVENLABS_API_KEY.",
      },
      cors,
    );
    return null;
  }
  const diagnostics = parseDiagnostics(obj.diagnostics);
  const hasText = Boolean(textContent.trim());

  if (!pageUrl || !/^https?:\/\//i.test(pageUrl)) {
    json(res, 400, { ok: false, error: "missing url" }, cors);
    return null;
  }

  if (extractOnly && mode === "page") {
    json(res, 400, { ok: false, error: "extractOnly requires mode=url" }, cors);
    return null;
  }

  if (mode === "page" && !hasText) {
    json(res, 400, { ok: false, error: "missing text" }, cors);
    return null;
  }

  let slidesSettings: SlideSettings | null;
  try {
    slidesSettings = resolveRequestSlidesSettings({ env, request: obj, resolveToolPath });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    json(res, 400, { ok: false, error: message }, cors);
    return null;
  }

  return {
    pageUrl,
    title,
    textContent,
    truncated,
    modelOverride,
    lengthRaw,
    languageRaw,
    promptOverride,
    noCache,
    extractOnly,
    mode,
    maxCharacters,
    format,
    overrides,
    slidesSettings,
    diagnostics,
    hasText,
  };
}
