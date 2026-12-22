import type { ExtractedLinkContent } from "../../../content/index.js";
import { buildUrlPrompt } from "../../../engine/web-prompt.js";
import type { UrlSummaryResolution } from "../../../engine/web-summary.js";
import { createCliTranslator, resolveCliLocaleFromEnv } from "../../../locale.js";
import { type SlideExtractionResult } from "../../../slides/index.js";
import {
  createThemeRenderer,
  resolveThemeNameFromSources,
  resolveTrueColor,
} from "../../../tty/theme.js";
import { hasUvxCli } from "../../env.js";
import {
  estimateWhisperTranscriptionCostUsd,
  formatOptionalNumber,
  formatOptionalString,
} from "../../format.js";
import { writeVerbose } from "../../logging.js";
import { createRunScopedMediaCache } from "../../run-media-cache.js";
import type { AssetSummaryResult } from "../asset/types.js";
import { deriveExtractionUi, logExtractionDiagnostics } from "./extract.js";
import { createUrlExtractionSession } from "./extraction-session.js";
import { createUrlFlowProgress, writeSlidesBackgroundFailureWarning } from "./flow-progress.js";
import { createMarkdownConverters } from "./markdown.js";
import { createUrlSlidesSession } from "./slides-session.js";
import { executeExtractedUrlSummary } from "./summary.js";
import type { UrlFlowContext } from "./types.js";
import { handleVideoOnlyExtractedContent } from "./video-only.js";

type UrlFlowResultBase = {
  extracted: ExtractedLinkContent;
  slides: SlideExtractionResult | null;
};

export type UrlFlowResult =
  | (UrlFlowResultBase & {
      kind: "delegated-summary";
      summary: AssetSummaryResult;
    })
  | (UrlFlowResultBase & {
      kind: "extraction";
      url: string;
      prompt: string;
      effectiveMarkdownMode: "off" | "auto" | "llm" | "readability";
    })
  | (UrlFlowResultBase & {
      kind: "summary";
      url: string;
      prompt: string;
      effectiveMarkdownMode: "off" | "auto" | "llm" | "readability";
      resolution: UrlSummaryResolution;
    });

export async function executeUrlFlow({
  ctx,
  url,
  isYoutubeUrl,
}: {
  ctx: UrlFlowContext;
  url: string;
  isYoutubeUrl: boolean;
}): Promise<UrlFlowResult> {
  if (!url) {
    throw new Error("Only HTTP and HTTPS URLs can be summarized");
  }

  const { io, flags, model, hooks } = ctx;
  ctx.perfTrace?.mark("url:start");
  const theme = createThemeRenderer({
    themeName: resolveThemeNameFromSources({ env: io.envForRun.SUMMARIZE_THEME }),
    enabled: flags.verboseColor,
    trueColor: resolveTrueColor(io.envForRun),
  });

  const markdown = createMarkdownConverters(ctx, { isYoutubeUrl });
  if (flags.firecrawlMode === "always" && isYoutubeUrl) {
    throw new Error(
      "--firecrawl always is not supported for YouTube URLs; use --youtube auto|web|yt-dlp|apify instead",
    );
  }
  if (flags.firecrawlMode === "always" && !model.apiStatus.firecrawlConfigured) {
    throw new Error("--firecrawl always requires FIRECRAWL_API_KEY");
  }

  const log = (message: string) =>
    writeVerbose(io.stderr, flags.verbose, message, flags.verboseColor, io.envForRun);
  log(
    `config url=${url} timeoutMs=${flags.timeoutMs} youtube=${flags.youtubeMode} firecrawl=${flags.firecrawlMode} length=${
      flags.lengthArg.kind === "preset"
        ? flags.lengthArg.preset
        : `${flags.lengthArg.maxCharacters} chars`
    } maxOutputTokens=${formatOptionalNumber(flags.maxOutputTokensArg)} retries=${flags.retries} json=${flags.json} extract=${flags.extractMode} format=${flags.format} preprocess=${flags.preprocessMode} markdownMode=${flags.markdownMode} model=${model.requestedModelLabel} videoMode=${flags.videoMode} embeddedVideo=${flags.embeddedVideoMode} timestamps=${flags.transcriptTimestamps ? "on" : "off"} diarize=${flags.transcriptDiarization ?? "off"} stream=${flags.streamingEnabled ? "on" : "off"} plain=${flags.plain}`,
  );
  log(
    `configFile path=${formatOptionalString(flags.configPath)} model=${formatOptionalString(
      flags.configModelLabel,
    )}`,
  );
  log(
    `env xaiKey=${Boolean(model.apiStatus.xaiApiKey)} openaiKey=${Boolean(model.apiStatus.apiKey)} zaiKey=${Boolean(model.apiStatus.zaiApiKey)} googleKey=${model.apiStatus.googleConfigured} anthropicKey=${model.apiStatus.anthropicConfigured} openrouterKey=${model.apiStatus.openrouterConfigured} apifyToken=${Boolean(model.apiStatus.apifyToken)} firecrawlKey=${model.apiStatus.firecrawlConfigured}`,
  );
  log(
    `markdown htmlRequested=${markdown.markdownRequested} transcriptRequested=${markdown.transcriptMarkdownRequested} provider=${markdown.markdownProvider}`,
  );

  const sharedMediaScope =
    isYoutubeUrl && flags.slides && flags.transcriptDiarization
      ? await createRunScopedMediaCache(ctx.mediaCache)
      : null;
  const mediaCtx = sharedMediaScope ? { ...ctx, mediaCache: sharedMediaScope.cache } : ctx;
  log("extract start");
  const {
    hooks: progressHooks,
    pauseProgress,
    progressStatus,
    renderStatus,
    renderStatusFromText,
    renderStatusWithMeta,
    spinner,
    stopProgress,
    websiteProgress,
  } = createUrlFlowProgress({ ctx: mediaCtx, theme });
  const flowCtx = progressHooks === hooks ? mediaCtx : { ...mediaCtx, hooks: progressHooks };
  const activeHooks = flowCtx.hooks;

  const extractionSession = createUrlExtractionSession({
    ctx: flowCtx,
    targetUrl: url,
    markdown,
    onProgress:
      websiteProgress || activeHooks.onLinkPreviewProgress
        ? (event) => {
            websiteProgress?.onProgress(event);
            activeHooks.onLinkPreviewProgress?.(event);
          }
        : null,
  });

  activeHooks.setClearProgressBeforeStdout(pauseProgress);
  let backgroundSlidesPromise: Promise<SlideExtractionResult | null> | null = null;
  try {
    let extracted = await extractionSession.fetchInitialExtract(url);
    const initialExtracted = extracted;
    activeHooks.onExtracted?.(extracted);
    ctx.perfTrace?.mark("url:extracted");
    const locale = resolveCliLocaleFromEnv(io.env);
    const t = createCliTranslator(locale);
    let extractionUi = deriveExtractionUi(extracted, locale);

    const formatSummaryProgress = (modelId?: string | null) =>
      theme.label(
        t("progress.urlSummary", {
          size: extractionUi.contentSizeLabel,
          source: extractionUi.viaSourceLabel,
          model: modelId ?? "",
          hasModel: Boolean(modelId),
        }),
      );

    const updateSummaryProgress = () => {
      if (!flags.progressEnabled) return;
      websiteProgress?.stop?.();
      progressStatus.setSummary(
        flags.extractMode
          ? theme.label(
              t("progress.urlExtracted", {
                size: extractionUi.contentSizeLabel,
                source: extractionUi.viaSourceLabel,
              }),
            )
          : formatSummaryProgress(),
        flags.extractMode ? null : t("summarizing"),
      );
    };

    const slidesSession = createUrlSlidesSession({
      ctx: flowCtx,
      url,
      extracted,
      cacheStore: extractionSession.cacheStore,
      progressStatus,
      renderStatus,
      renderStatusFromText,
      updateSummaryProgress,
    });

    updateSummaryProgress();
    logExtractionDiagnostics(extracted, log);
    const transcriptCacheStatus = extracted.diagnostics?.transcript?.cacheStatus;
    if (transcriptCacheStatus && transcriptCacheStatus !== "unknown") {
      log(`cache ${transcriptCacheStatus} transcript`);
    }

    if (
      flags.extractMode &&
      markdown.markdownRequested &&
      flags.preprocessMode !== "off" &&
      markdown.effectiveMarkdownMode === "auto" &&
      !extracted.diagnostics.markdown.used &&
      !hasUvxCli(io.env)
    ) {
      io.stderr.write(`${t("tip.uvx")}\n`);
    }

    const videoOnlyResult = await handleVideoOnlyExtractedContent({
      ctx,
      extracted,
      extractionUi,
      isYoutubeUrl,
      fetchWithCache: extractionSession.fetchWithCache,
      runSlidesExtraction: slidesSession.runSlidesExtraction,
      renderStatus,
      renderStatusWithMeta,
      spinner,
      styleDim: theme.dim,
      updateSummaryProgress,
      accent: theme.accent,
    });
    if (videoOnlyResult.handled) {
      return {
        kind: "delegated-summary",
        extracted: videoOnlyResult.extracted,
        slides: videoOnlyResult.slides,
        summary: videoOnlyResult.summary,
      };
    }
    extracted = videoOnlyResult.extracted;
    extractionUi = videoOnlyResult.extractionUi;
    slidesSession.setExtracted(extracted);
    if (extracted !== initialExtracted) {
      activeHooks.onExtracted?.(extracted);
    }
    updateSummaryProgress();

    if (flags.slides) {
      backgroundSlidesPromise = slidesSession.runSlidesExtraction().catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        writeSlidesBackgroundFailureWarning({ ctx, theme, message });
        log(`slides failed: ${message}`);
        return null;
      });
    }

    let slidesForPrompt: SlideExtractionResult | null = null;
    if (slidesSession.slidesTimelinePromise) {
      slidesForPrompt = await slidesSession.slidesTimelinePromise;
    }

    const prompt = buildUrlPrompt({
      extracted,
      outputLanguage: flags.outputLanguage,
      lengthArg: flags.lengthArg,
      promptOverride: flags.promptOverride ?? null,
      lengthInstruction: flags.lengthInstruction ?? null,
      languageInstruction: flags.languageInstruction ?? null,
      slides: slidesForPrompt ?? slidesSession.getSlidesExtracted() ?? null,
    });
    ctx.perfTrace?.mark("url:prompt");

    const transcriptionCostUsd = estimateWhisperTranscriptionCostUsd({
      transcriptionProvider: extracted.transcriptionProvider,
      transcriptSource: extracted.transcriptSource,
      mediaDurationSeconds: extracted.mediaDurationSeconds,
      openaiWhisperUsdPerMinute: model.openaiWhisperUsdPerMinute,
    });
    activeHooks.setTranscriptionCost(transcriptionCostUsd);

    if (flags.extractMode) {
      let extractedForOutput = extracted;
      if (markdown.transcriptMarkdownRequested && markdown.convertTranscriptToMarkdown) {
        if (flags.progressEnabled) {
          spinner.setText(renderStatus("progress.transcriptMarkdown"));
        }
        const markdownContent = await markdown.convertTranscriptToMarkdown({
          title: extracted.title,
          source: extracted.siteName,
          transcript: extracted.content,
          timeoutMs: flags.timeoutMs,
          outputLanguage: flags.outputLanguage,
        });
        extractedForOutput = {
          ...extracted,
          content: markdownContent,
          diagnostics: {
            ...extracted.diagnostics,
            markdown: {
              ...extracted.diagnostics.markdown,
              requested: true,
              used: true,
              provider: "llm",
              notes: "transcript",
            },
          },
        };
      }
      return {
        kind: "extraction",
        url,
        extracted: extractedForOutput,
        prompt,
        effectiveMarkdownMode: markdown.effectiveMarkdownMode,
        slides: slidesSession.getSlidesExtracted() ?? slidesForPrompt ?? null,
      };
    }

    const onModelChosen = (modelId: string) => {
      activeHooks.onModelChosen?.(modelId);
      if (!flags.progressEnabled) return;
      progressStatus.setSummary(formatSummaryProgress(modelId), t("summarizing"));
    };

    const resolution = await executeExtractedUrlSummary({
      ctx: flowCtx,
      url,
      extracted,
      prompt,
      onModelChosen,
      slides: slidesSession.getSlidesExtracted() ?? slidesForPrompt ?? null,
      slidesOutput: slidesSession.slidesOutput,
    });
    ctx.perfTrace?.mark("url:summary-done");
    return {
      kind: "summary",
      url,
      extracted,
      prompt,
      effectiveMarkdownMode: markdown.effectiveMarkdownMode,
      resolution,
      slides: slidesSession.getSlidesExtracted() ?? slidesForPrompt ?? null,
    };
  } finally {
    if (backgroundSlidesPromise) {
      await backgroundSlidesPromise;
    }
    activeHooks.clearProgressIfCurrent(pauseProgress);
    stopProgress();
    await sharedMediaScope?.cleanup();
  }
}
