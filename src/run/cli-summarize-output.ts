import type { SummarizeResult } from "../application/summarize-contracts.js";
import { deriveExtractionUi } from "./flows/url/extract.js";
import { createSlidesTerminalOutput } from "./flows/url/slides-output.js";
import { outputExtractedUrl, presentExtractedUrlSummary } from "./flows/url/summary.js";
import type { UrlFlowContext } from "./flows/url/types.js";
import { estimateWhisperTranscriptionCostUsd, formatUSD } from "./format.js";

type CliUrlSummarizeResult = Exclude<
  SummarizeResult,
  { kind: "asset-summary" | "asset-extraction" | "asset-media" }
>;

function buildTranscriptionCostLabel(
  ctx: UrlFlowContext,
  result: CliUrlSummarizeResult,
): string | null {
  const costUsd = estimateWhisperTranscriptionCostUsd({
    transcriptionProvider: result.extracted.transcriptionProvider,
    transcriptSource: result.extracted.transcriptSource,
    mediaDurationSeconds: result.extracted.mediaDurationSeconds,
    openaiWhisperUsdPerMinute: ctx.model.openaiWhisperUsdPerMinute,
  });
  return typeof costUsd === "number" ? `txcost=${formatUSD(costUsd)}` : null;
}

export async function presentCliSummarizeResult(options: {
  ctx: UrlFlowContext;
  result: SummarizeResult;
}): Promise<void> {
  const { ctx, result } = options;
  if (
    result.kind === "asset-summary" ||
    result.kind === "asset-extraction" ||
    result.kind === "asset-media"
  ) {
    throw new Error("CLI URL presentation requires a URL result");
  }
  if (result.details.kind === "delegated-asset") {
    throw new Error("CLI delegated asset presentation requires an asset context");
  }
  if (result.input.kind !== "url") {
    throw new Error("CLI URL presentation requires a URL result");
  }

  const extractionUi = deriveExtractionUi(result.extracted);
  const transcriptionCostLabel = buildTranscriptionCostLabel(ctx, result);
  const extractionSlidesReady =
    result.kind === "extraction" &&
    Boolean(result.slides?.slides.length) &&
    Boolean(result.slides?.slides.every((slide) => slide.imagePath.trim().length > 0));
  const slidesOutputEnabled =
    Boolean(ctx.flags.slides) &&
    !ctx.flags.json &&
    (result.kind === "extraction"
      ? extractionSlidesReady
      : result.details.kind === "url-summary" &&
        result.details.resolution.kind === "summary" &&
        !result.details.resolution.summaryEmitted);
  const slidesOutput = createSlidesTerminalOutput({
    io: ctx.io,
    flags: {
      plain: ctx.flags.plain,
      lengthArg: ctx.flags.lengthArg,
      slidesDebug: ctx.flags.slidesDebug,
    },
    extracted: result.extracted,
    slides: result.slides,
    enabled: slidesOutputEnabled,
    outputMode: "delta",
    clearProgressForStdout: ctx.hooks.clearProgressForStdout,
    restoreProgressAfterStdout: ctx.hooks.restoreProgressAfterStdout ?? null,
  });
  if (result.details.kind === "visible-page")
    throw new Error("CLI URL presentation requires URL summary details");
  const output = {
    ctx,
    url: result.input.url,
    extracted: result.extracted,
    extractionUi,
    prompt: result.details.prompt,
    effectiveMarkdownMode: result.details.effectiveMarkdownMode,
    transcriptionCostLabel,
    slides: result.slides,
    slidesOutput,
  };
  if (result.details.kind === "url-extraction") return outputExtractedUrl(output);
  return presentExtractedUrlSummary({ ...output, resolution: result.details.resolution });
}
