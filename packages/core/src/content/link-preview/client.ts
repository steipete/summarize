import type { MediaCache, TranscriptCache } from "../cache/types.js";
import {
  resolveTranscriptionConfig,
  type TranscriptionConfig,
} from "../transcript/transcription-config.js";
import { fetchLinkContent } from "./content/index.js";
import type { ExtractedLinkContent, FetchLinkContentOptions } from "./content/types.js";
import type {
  ConvertHtmlToMarkdown,
  LinkPreviewDeps,
  LinkPreviewProgressEvent,
  ResolveTwitterCookies,
  ScrapeWithFirecrawl,
} from "./deps.js";

/** Public client used by external consumers to fetch link content. */
export interface LinkPreviewClient {
  fetchLinkContent(url: string, options?: FetchLinkContentOptions): Promise<ExtractedLinkContent>;
}

/** Public options for wiring dependencies into the link preview client. */
export interface LinkPreviewClientOptions {
  fetch?: typeof fetch;
  env?: Record<string, string | undefined>;
  scrapeWithFirecrawl?: ScrapeWithFirecrawl | null;
  apifyApiToken?: string | null;
  ytDlpPath?: string | null;
  transcription?: Partial<TranscriptionConfig> | null;
  falApiKey?: string | null;
  groqApiKey?: string | null;
  assemblyaiApiKey?: string | null;
  deepgramApiKey?: string | null;
  openrouterApiKey?: string | null;
  elevenlabsApiKey?: string | null;
  geminiApiKey?: string | null;
  openaiApiKey?: string | null;
  convertHtmlToMarkdown?: ConvertHtmlToMarkdown | null;
  transcriptCache?: TranscriptCache | null;
  mediaCache?: MediaCache | null;
  readTweetWithBird?: LinkPreviewDeps["readTweetWithBird"];
  resolveTwitterCookies?: ResolveTwitterCookies | null;
  onProgress?: ((event: LinkPreviewProgressEvent) => void) | null;
}

/** Public factory for a link preview client with injectable dependencies. */
export function createLinkPreviewClient(options: LinkPreviewClientOptions = {}): LinkPreviewClient {
  const fetchImpl: typeof fetch = options.fetch ?? globalThis.fetch;
  const env = typeof options.env === "object" && options.env ? options.env : undefined;
  const scrape: ScrapeWithFirecrawl | null = options.scrapeWithFirecrawl ?? null;
  const apifyApiToken = typeof options.apifyApiToken === "string" ? options.apifyApiToken : null;
  const ytDlpPath = typeof options.ytDlpPath === "string" ? options.ytDlpPath : null;
  const falApiKey = typeof options.falApiKey === "string" ? options.falApiKey : null;
  const groqApiKey = typeof options.groqApiKey === "string" ? options.groqApiKey : null;
  const assemblyaiApiKey =
    typeof options.assemblyaiApiKey === "string" ? options.assemblyaiApiKey : null;
  const deepgramApiKey = typeof options.deepgramApiKey === "string" ? options.deepgramApiKey : null;
  const openrouterApiKey =
    typeof options.openrouterApiKey === "string" ? options.openrouterApiKey : null;
  const elevenlabsApiKey =
    typeof options.elevenlabsApiKey === "string" ? options.elevenlabsApiKey : null;
  const geminiApiKey = typeof options.geminiApiKey === "string" ? options.geminiApiKey : null;
  const openaiApiKey = typeof options.openaiApiKey === "string" ? options.openaiApiKey : null;
  const transcription = resolveTranscriptionConfig({
    env,
    transcription: options.transcription ?? null,
    falApiKey,
    groqApiKey,
    assemblyaiApiKey,
    deepgramApiKey,
    openrouterApiKey,
    elevenlabsApiKey,
    geminiApiKey,
    openaiApiKey,
  });
  const convertHtmlToMarkdown: ConvertHtmlToMarkdown | null = options.convertHtmlToMarkdown ?? null;
  const transcriptCache: TranscriptCache | null = options.transcriptCache ?? null;
  const mediaCache: MediaCache | null = options.mediaCache ?? null;
  const readTweetWithBird =
    typeof options.readTweetWithBird === "function" ? options.readTweetWithBird : null;
  const resolveTwitterCookies =
    typeof options.resolveTwitterCookies === "function" ? options.resolveTwitterCookies : null;
  const onProgress = typeof options.onProgress === "function" ? options.onProgress : null;

  return {
    fetchLinkContent: (url: string, contentOptions?: FetchLinkContentOptions) =>
      fetchLinkContent(url, contentOptions, {
        fetch: fetchImpl,
        env,
        scrapeWithFirecrawl: scrape,
        apifyApiToken,
        ytDlpPath,
        transcription,
        falApiKey,
        groqApiKey,
        assemblyaiApiKey,
        deepgramApiKey,
        openrouterApiKey,
        elevenlabsApiKey,
        geminiApiKey,
        openaiApiKey,
        convertHtmlToMarkdown,
        transcriptCache,
        mediaCache,
        readTweetWithBird,
        resolveTwitterCookies,
        onProgress,
      }),
  };
}
