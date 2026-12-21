import type { SummaryLength } from "@steipete/summarize-core";
import type { ExecutableRunModel } from "../../../application/model-runtime.js";
import type { CacheState } from "../../../cache.js";
import type {
  ExtractedLinkContent,
  LinkPreviewProgressEvent,
  MediaCache,
} from "../../../content/index.js";
import type { RunMetricsReport } from "../../../costs.js";
import type { StreamMode } from "../../../flags.js";
import type { OutputLanguage } from "../../../language.js";
import type { CliProgressCallback } from "../../../locale.js";
import type { ExecFileFn } from "../../../markitdown.js";
import type {
  SlideExtractionResult,
  SlideImage,
  SlideSettings,
  SlideSourceKind,
} from "../../../slides/index.js";
import type { SpeakerIdentificationSettings } from "../../../speaker-identification/index.js";
import type { PerfTrace } from "../../perf-trace.js";
import type { AssetSummaryResult, SummarizeAssetArgs } from "../asset/types.js";

type UrlFlowIo = {
  env: Record<string, string | undefined>;
  envForRun: Record<string, string | undefined>;
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
  execFileImpl: ExecFileFn;
  fetch: typeof fetch;
  urlFetch?: typeof fetch;
};

export type UrlFlowFlags = {
  timeoutMs: number;
  maxExtractCharacters?: number | null;
  retries: number;
  format: "text" | "markdown";
  markdownMode: "off" | "auto" | "llm" | "readability";
  preprocessMode: "off" | "auto" | "always";
  youtubeMode: "auto" | "web" | "yt-dlp" | "apify" | "no-auto";
  firecrawlMode: "off" | "auto" | "always";
  videoMode: "auto" | "transcript" | "understand";
  embeddedVideoMode: "auto" | "off" | "prefer" | "both";
  transcriptTimestamps: boolean;
  transcriptDiarization: "auto" | "elevenlabs" | "openai" | null;
  speakerIdentification: SpeakerIdentificationSettings | null;
  outputLanguage: OutputLanguage;
  lengthArg: { kind: "preset"; preset: SummaryLength } | { kind: "chars"; maxCharacters: number };
  forceSummary: boolean;
  promptOverride?: string | null;
  lengthInstruction?: string | null;
  languageInstruction?: string | null;
  summaryCacheBypass: boolean;
  maxOutputTokensArg: number | null;
  json: boolean;
  extractMode: boolean;
  metricsEnabled: boolean;
  metricsDetailed: boolean;
  shouldComputeReport: boolean;
  runStartedAtMs: number;
  verbose: boolean;
  verboseColor: boolean;
  progressEnabled: boolean;
  streamMode: StreamMode;
  streamingEnabled: boolean;
  plain: boolean;
  configPath: string | null;
  configModelLabel: string | null;
  slides: SlideSettings | null;
  slidesDebug: boolean;
  slidesOutput?: boolean;
  throwOnAssetLikeHtmlError?: boolean;
};

export type UrlFlowEventHooks = {
  onModelChosen?: ((modelId: string) => void) | null;
  onExtracted?: ((extracted: ExtractedLinkContent) => void) | null;
  onSlidesExtracted?: ((slides: SlideExtractionResult) => void) | null;
  onSlidesProgress?: CliProgressCallback | null;
  onSlidesDone?: ((result: { ok: boolean; error?: string | null }) => void) | null;
  onSlideChunk?: (chunk: {
    slide: SlideImage;
    meta: {
      slidesDir: string;
      sourceUrl: string;
      sourceId: string;
      sourceKind: SlideSourceKind;
      ocrAvailable: boolean;
    };
  }) => void;
  onLinkPreviewProgress?: ((event: LinkPreviewProgressEvent) => void) | null;
  onSummaryCached?: ((cached: boolean) => void) | null;
};

export type UrlFlowRuntimeHooks = {
  setTranscriptionCost: (costUsd: number | null) => void;
  summarizeAsset: (args: SummarizeAssetArgs) => Promise<AssetSummaryResult>;
  writeViaFooter: (parts: string[]) => void;
  clearProgressForStdout: () => void;
  restoreProgressAfterStdout?: (() => void) | null;
  setClearProgressBeforeStdout: (fn: (() => undefined | (() => void)) | null) => void;
  clearProgressIfCurrent: (fn: () => void) => void;
  buildReport: () => Promise<RunMetricsReport>;
  estimateCostUsd: () => Promise<number | null>;
};

export type UrlFlowContext = {
  io: UrlFlowIo;
  flags: UrlFlowFlags;
  model: ExecutableRunModel;
  cache: CacheState;
  mediaCache: MediaCache | null;
  perfTrace?: PerfTrace | null;
  hooks: UrlFlowEventHooks & UrlFlowRuntimeHooks;
};
