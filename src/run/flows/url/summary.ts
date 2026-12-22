import {
  coerceSummaryWithSlides,
  interleaveSlidesIntoTranscript,
} from "@steipete/summarize-core/slides";
import {
  readLastSuccessfulCliProvider,
  writeLastSuccessfulCliProvider,
} from "../../../application/cli-fallback-state.js";
import type { UrlSummaryPresentationResolution } from "../../../application/url-result.js";
import type { ExtractedLinkContent } from "../../../content/index.js";
import type { RunMetricsReport } from "../../../costs.js";
import { resolveUrlSummaryExecution } from "../../../engine/web-summary.js";
import {
  type CliMessage,
  cliMessage,
  createCliTranslator,
  resolveCliLocaleFromEnv,
} from "../../../locale.js";
import type { SlideExtractionResult } from "../../../slides/index.js";
import type { FinishLabel } from "../../finish-line-types.js";
import { buildExtractFinishLabel, writeFinishLine } from "../../finish-line.js";
import { writeVerbose } from "../../logging.js";
import { writeTerminalText } from "../../terminal-output.js";
import type { UrlExtractionUi } from "./extract.js";
import type { SlidesTerminalOutput } from "./slides-output.js";
import { formatSourceMetricsHeader } from "./source-metrics.js";
import { buildFinishExtras, pickModelForFinishLine } from "./summary-finish.js";
import { type UrlOutput, writeUrlJsonOutput } from "./summary-json.js";
import type { UrlFlowContext } from "./types.js";

type ExtractedUrlOutputArgs = UrlOutput & {
  extractionUi: UrlExtractionUi;
  transcriptionCostLabel: string | null;
  slidesOutput?: SlidesTerminalOutput | null;
};

async function writeUrlMetricsFinishLine({
  ctx,
  extracted,
  report,
  transcriptionCostLabel,
  label,
  elapsedLabel,
  model,
  clearProgress,
}: {
  ctx: UrlFlowContext;
  extracted: ExtractedLinkContent;
  report: RunMetricsReport | null;
  transcriptionCostLabel: string | null;
  label: FinishLabel | null;
  elapsedLabel?: string | CliMessage | null;
  model: string | null;
  clearProgress?: boolean;
}) {
  const { io, flags, hooks } = ctx;
  if (!flags.metricsEnabled || !report) return;
  if (clearProgress) hooks.clearProgressForStdout();
  const costUsd = await hooks.estimateCostUsd();
  writeFinishLine({
    stderr: io.stderr,
    env: io.envForRun,
    elapsedMs: Date.now() - flags.runStartedAtMs,
    elapsedLabel: elapsedLabel ?? null,
    label,
    model,
    report,
    costUsd,
    detailed: flags.metricsDetailed,
    extraParts: buildFinishExtras({
      extracted,
      metricsDetailed: flags.metricsDetailed,
      transcriptionCostLabel,
    }),
    color: flags.verboseColor,
  });
}

async function outputSummaryFromExtractedContent(
  output: ExtractedUrlOutputArgs,
  {
    footerLabel,
    verboseMessage,
  }: Extract<UrlSummaryPresentationResolution, { kind: "use-extracted" }>,
) {
  const { ctx, extracted, extractionUi, transcriptionCostLabel } = output;
  const { io, flags, model, hooks } = ctx;

  hooks.clearProgressForStdout();
  const finishModel = pickModelForFinishLine(model.llmCalls, null);

  if (flags.json) {
    const finishReport = await writeUrlJsonOutput({
      ...output,
      summary: extracted.content,
      llm: null,
    });
    await writeUrlMetricsFinishLine({
      ctx,
      extracted,
      report: finishReport,
      transcriptionCostLabel,
      label: extractionUi.finishSourceLabel,
      model: finishModel,
      clearProgress: true,
    });
    return;
  }

  io.stdout.write(`${extracted.content}\n`);
  hooks.restoreProgressAfterStdout?.();
  if (extractionUi.footerParts.length > 0) {
    const footer = footerLabel
      ? [...extractionUi.footerParts, footerLabel]
      : extractionUi.footerParts;
    hooks.writeViaFooter(footer);
  }
  if (verboseMessage && flags.verbose) {
    writeVerbose(io.stderr, flags.verbose, verboseMessage, flags.verboseColor, io.envForRun);
  }
}

export async function outputExtractedUrl(output: ExtractedUrlOutputArgs) {
  const {
    ctx,
    extracted,
    extractionUi,
    effectiveMarkdownMode,
    transcriptionCostLabel,
    slides,
    slidesOutput,
  } = output;
  const { io, flags, model, hooks } = ctx;

  hooks.clearProgressForStdout();
  const finishLabel = buildExtractFinishLabel({
    extracted: { diagnostics: extracted.diagnostics },
    format: flags.format,
    markdownMode: effectiveMarkdownMode,
    hasMarkdownLlmCall: model.llmCalls.some((call) => call.purpose === "markdown"),
  });
  const finishModel = pickModelForFinishLine(model.llmCalls, null);

  if (flags.json) {
    const finishReport = await writeUrlJsonOutput({
      ...output,
      summary: null,
      llm: null,
    });
    await writeUrlMetricsFinishLine({
      ctx,
      extracted,
      report: finishReport,
      transcriptionCostLabel,
      label: finishLabel,
      model: finishModel,
    });
    return;
  }

  const timed = extracted.transcriptTimedText
    ? /* i18n-ignore: Stable extracted-content heading, independent of interface locale. */ `Transcript:\n${extracted.transcriptTimedText}`
    : null;
  const sourceMetricsHeader = formatSourceMetricsHeader(
    extracted.sourceMetrics,
    resolveCliLocaleFromEnv(io.env),
  );
  const withHeader = (text: string) =>
    sourceMetricsHeader ? `${sourceMetricsHeader}\n\n${text}` : text;
  const renderSlides = slidesOutput && slides?.slides.length ? slidesOutput : null;
  if (renderSlides && slides) {
    const content = timed
      ? withHeader(
          interleaveSlidesIntoTranscript({
            transcriptTimedText: timed,
            slides: slides.slides.map(({ index, timestamp }) => ({ index, timestamp })),
          }),
        )
      : `${withHeader(extracted.content).trimEnd()}\n\n${slides.slides.map((slide) => `[slide:${slide.index}]`).join("\n")}`;
    await renderSlides.renderFromText(content);
  } else {
    const content =
      flags.transcriptTimestamps &&
      timed &&
      extracted.transcriptSource &&
      extracted.content.toLowerCase().startsWith("transcript:")
        ? timed
        : extracted.content;
    writeTerminalText(io, withHeader(content), flags.format, flags.plain);
  }
  hooks.restoreProgressAfterStdout?.();
  const slideFooter = slides
    ? [
        createCliTranslator(resolveCliLocaleFromEnv(io.envForRun))("footer.slides", {
          count: slides.slides.length,
        }),
      ]
    : [];
  hooks.writeViaFooter([...extractionUi.footerParts, ...slideFooter]);
  const report = flags.shouldComputeReport ? await hooks.buildReport() : null;
  await writeUrlMetricsFinishLine({
    ctx,
    extracted,
    report,
    transcriptionCostLabel,
    label: finishLabel,
    model: finishModel,
    clearProgress: !renderSlides,
  });
}

export async function executeExtractedUrlSummary({
  ctx,
  url,
  extracted,
  prompt,
  onModelChosen,
  slides,
  slidesOutput,
}: {
  ctx: UrlFlowContext;
  url: string;
  extracted: ExtractedLinkContent;
  prompt: string;
  onModelChosen?: ((modelId: string) => void) | null;
  slides?: SlideExtractionResult | null;
  slidesOutput?: SlidesTerminalOutput | null;
}) {
  const { io, flags, hooks } = ctx;
  return resolveUrlSummaryExecution({
    ctx,
    url,
    extracted,
    prompt,
    onModelChosen,
    slides,
    streamHandler: slidesOutput?.streamHandler ?? null,
    runtime: {
      log: (message) =>
        writeVerbose(io.stderr, flags.verbose, message, flags.verboseColor, io.envForRun),
      trace: (name, detail) => ctx.perfTrace?.mark(name, detail),
      onSummaryCached: hooks.onSummaryCached ?? null,
      readLastSuccessfulCliProvider: () => readLastSuccessfulCliProvider(io.envForRun),
      rememberCliProvider: (provider) =>
        writeLastSuccessfulCliProvider({ env: io.envForRun, provider }),
    },
  });
}

export async function presentExtractedUrlSummary(
  output: ExtractedUrlOutputArgs & { resolution: UrlSummaryPresentationResolution },
) {
  const { ctx, extracted, extractionUi, transcriptionCostLabel, slides, slidesOutput, resolution } =
    output;
  const { io, flags, hooks } = ctx;
  if (resolution.kind === "use-extracted") {
    return outputSummaryFromExtractedContent(output, resolution);
  }
  const { normalizedSummary, summaryEmitted, summaryFromCache, llm } = resolution;

  if (flags.json) {
    const finishReport = await writeUrlJsonOutput({
      ...output,
      summary: normalizedSummary,
      llm: {
        provider: llm.provider,
        model: llm.model,
        maxCompletionTokens: llm.maxCompletionTokens,
        strategy: "single",
      },
    });
    await writeUrlMetricsFinishLine({
      ctx,
      extracted,
      report: finishReport,
      transcriptionCostLabel,
      label: extractionUi.finishSourceLabel,
      elapsedLabel: summaryFromCache ? cliMessage("finish.cached") : null,
      model: llm.model,
    });
    return;
  }

  if (!summaryEmitted) {
    if (slidesOutput) {
      const summaryForSlides =
        slides && slides.slides.length > 0
          ? coerceSummaryWithSlides({
              markdown: normalizedSummary,
              slides: slides.slides.map((slide) => ({
                index: slide.index,
                timestamp: slide.timestamp,
              })),
              transcriptTimedText: extracted.transcriptTimedText ?? null,
              lengthArg: flags.lengthArg,
            })
          : normalizedSummary;
      await slidesOutput.renderFromText(summaryForSlides);
    } else {
      hooks.clearProgressForStdout();
      writeTerminalText(io, normalizedSummary, "summary", flags.plain);
      hooks.restoreProgressAfterStdout?.();
    }
  }

  const report = flags.shouldComputeReport ? await hooks.buildReport() : null;
  await writeUrlMetricsFinishLine({
    ctx,
    extracted,
    report,
    transcriptionCostLabel,
    label: extractionUi.finishSourceLabel,
    elapsedLabel: summaryFromCache ? cliMessage("finish.cached") : null,
    model: llm.canonical,
  });
}
