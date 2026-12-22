import { executeSummarize } from "../application/execute-summarize.js";
import type { SummarizeExecutionResources } from "../application/execution-resources.js";
import type {
  AssetExecutionInput,
  SummarizeRequest,
  SummarizeResult,
  SummarizeRuntime,
} from "../application/summarize-contracts.js";
import type { CliInputProgress } from "./cli-input-progress.js";
import { presentCliSummarizeResult } from "./cli-summarize-output.js";
import { presentMediaFileResult, type MediaFileExecutionResult } from "./flows/asset/media.js";
import { outputExtractedAsset } from "./flows/asset/output.js";
import { presentAssetSummary } from "./flows/asset/summary.js";
import type { PresentAssetSummaryArgs } from "./flows/asset/types.js";

function toPresentAssetSummaryArgs(input: AssetExecutionInput): PresentAssetSummaryArgs {
  return {
    sourceKind: input.sourceKind,
    sourceLabel: input.source,
    attachment: {
      kind: input.mediaType.startsWith("image/") ? "image" : "file",
      mediaType: input.mediaType,
      filename: input.filename,
    },
  };
}

// Stdin is acquired through a temp file that has already been removed by presentation time.
const stdinSource = { sourceKind: "stdin", sourceLabel: "-" } as const;

function toStdinMediaResult(details: MediaFileExecutionResult): MediaFileExecutionResult {
  return details.kind === "extraction"
    ? { ...details, extractionArgs: { ...details.extractionArgs, ...stdinSource } }
    : { ...details, summaryArgs: { ...details.summaryArgs, ...stdinSource } };
}

export async function executeCliSummary(options: {
  request: SummarizeRequest;
  runtime: SummarizeRuntime;
  prepared: Pick<SummarizeExecutionResources, "assetSummaryContext" | "urlFlowContext">;
  progress: CliInputProgress;
  extractionOutputContext: Omit<
    Parameters<typeof outputExtractedAsset>[0],
    "sourceKind" | "sourceLabel" | "attachment" | "extracted" | "elapsedMs" | "report" | "costUsd"
  >;
}): Promise<SummarizeResult> {
  const fromStdin = options.request.input.kind === "stdin";
  const present = async (result: SummarizeResult) => {
    if (result.kind === "asset-summary") {
      const args = toPresentAssetSummaryArgs(result.input);
      await presentAssetSummary(
        options.prepared.assetSummaryContext,
        fromStdin ? { ...args, ...stdinSource } : args,
        result.details,
      );
      return;
    }
    if (result.kind === "asset-extraction") {
      await outputExtractedAsset({
        ...options.extractionOutputContext,
        sourceKind: fromStdin ? "stdin" : result.input.sourceKind,
        sourceLabel: fromStdin ? "-" : result.input.source,
        attachment: result.input,
        extracted: result.extracted,
        elapsedMs: result.elapsedMs,
        report: result.report,
        costUsd: result.costUsd,
      });
      return;
    }
    if (result.kind === "asset-media") {
      await presentMediaFileResult(
        options.prepared.assetSummaryContext,
        fromStdin ? toStdinMediaResult(result.details) : result.details,
      );
      return;
    }
    if (result.kind === "summary" && result.details.kind === "delegated-asset") {
      await presentAssetSummary(
        options.prepared.assetSummaryContext,
        toPresentAssetSummaryArgs({ ...result.details.summary.extracted, sourceKind: "asset-url" }),
        result.details.summary,
      );
      return;
    }
    await presentCliSummarizeResult({
      ctx: options.prepared.urlFlowContext,
      result,
    });
  };

  try {
    const result = await executeSummarize(
      options.request,
      options.runtime,
      options.progress.handleEvent,
      options.prepared,
    );
    await present(result);
    return result;
  } finally {
    options.progress.stop();
  }
}
