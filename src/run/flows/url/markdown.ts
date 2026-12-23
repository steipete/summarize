import type { ConvertHtmlToMarkdown } from "@steipete/summarize-core/content";
import { ANTHROPIC_DEFAULT_MODEL } from "@steipete/summarize-core/runtime";
import { resolveFixedModelAttempt } from "../../../application/model-attempts.js";
import type { ModelAttempt } from "../../../engine/types.js";
import {
  createLlmMarkdownConverters,
  type ConvertTranscriptToMarkdown,
} from "../../../llm/markdown-converters.js";
import { parseGatewayStyleModelId } from "../../../llm/model-id.js";
import { mergeRequestOptionsForProvider } from "../../../llm/model-options.js";
import { CliError } from "../../../locale.js";
import { convertToMarkdownWithMarkitdown } from "../../../markitdown.js";
import { parseRequestedModelId } from "../../../model-spec.js";
import { hasUvxCli } from "../../env.js";
import { createRetryLogger } from "../../logging.js";
import type { UrlFlowContext } from "./types.js";

type MarkdownModel = ModelAttempt & {
  transport: "native" | "openrouter";
  llmModelId: string;
};

type MarkdownConverters = {
  markdownRequested: boolean;
  transcriptMarkdownRequested: boolean;
  effectiveMarkdownMode: "off" | "auto" | "llm" | "readability";
  markdownProvider:
    | "none"
    | "xai"
    | "openai"
    | "google"
    | "anthropic"
    | "zai"
    | "nvidia"
    | "minimax"
    | "ollama";
  convertHtmlToMarkdown: ConvertHtmlToMarkdown | null;
  convertTranscriptToMarkdown: ConvertTranscriptToMarkdown | null;
};

export function createMarkdownConverters(
  ctx: UrlFlowContext,
  options: { isYoutubeUrl: boolean },
): MarkdownConverters {
  const markdownRequested = ctx.flags.format === "markdown" && !options.isYoutubeUrl;
  if (markdownRequested && ctx.flags.markdownMode === "off") {
    throw new CliError("error.markdownConflict");
  }

  const transcriptMarkdownRequested =
    ctx.flags.format === "markdown" &&
    options.isYoutubeUrl &&
    ctx.flags.markdownMode === "llm" &&
    !ctx.flags.transcriptTimestamps;

  const effectiveMarkdownMode =
    markdownRequested || transcriptMarkdownRequested ? ctx.flags.markdownMode : "off";

  const resolveMarkdownModel = (modelId: string): MarkdownModel => {
    const requested = parseRequestedModelId(modelId);
    if (requested.kind !== "fixed" || requested.transport === "cli") {
      throw new CliError("error.markdownModel", { modelId });
    }
    const attempt = resolveFixedModelAttempt({
      requestedModel: requested,
      providerRuntime: ctx.model.summaryEngine.providerRuntime,
    });
    if (attempt.transport === "cli" || !attempt.llmModelId) {
      throw new CliError("error.markdownModel", { modelId });
    }
    return attempt as MarkdownModel;
  };

  const markdownModel: MarkdownModel | null = (() => {
    if (!markdownRequested && !transcriptMarkdownRequested) return null;

    // Prefer the explicitly chosen native model; otherwise choose the first configured default.
    if (
      ctx.model.requestedModel.kind === "fixed" &&
      ctx.model.requestedModel.transport === "native"
    ) {
      const attempt = resolveFixedModelAttempt({
        requestedModel: ctx.model.requestedModel,
        providerRuntime: ctx.model.summaryEngine.providerRuntime,
      });
      if (attempt.transport === "cli" || !attempt.llmModelId) {
        throw new CliError("error.markdownFixedModel");
      }
      return attempt as MarkdownModel;
    }
    if (ctx.model.apiStatus.googleConfigured) {
      return resolveMarkdownModel("google/gemini-3-flash");
    }
    if (ctx.model.apiStatus.apiKey) {
      return resolveMarkdownModel("openai/gpt-6-luna");
    }
    if (ctx.model.apiStatus.openrouterConfigured) {
      return resolveMarkdownModel("openrouter/openai/gpt-6-luna");
    }
    if (ctx.model.apiStatus.anthropicConfigured) {
      return resolveMarkdownModel(`anthropic/${ANTHROPIC_DEFAULT_MODEL}`);
    }
    if (ctx.model.apiStatus.xaiApiKey) {
      return resolveMarkdownModel("xai/grok-4-fast-non-reasoning");
    }
    return null;
  })();

  const markdownProvider = markdownModel
    ? parseGatewayStyleModelId(markdownModel.llmModelId).provider
    : "none";
  const hasKey = markdownModel && ctx.model.summaryEngine.envHasKeyFor(markdownModel.requiredEnv);
  if (effectiveMarkdownMode === "llm" && !hasKey) {
    const key = markdownModel?.requiredEnv ?? "GEMINI_API_KEY";
    const required =
      key === "GEMINI_API_KEY"
        ? "GEMINI_API_KEY (or GOOGLE_GENERATIVE_AI_API_KEY / GOOGLE_API_KEY)"
        : key;
    throw new CliError("error.markdownKey", { required });
  }

  const llmConverters = markdownModel
    ? createLlmMarkdownConverters({
        modelId: markdownModel.llmModelId,
        forceOpenRouter: markdownModel.forceOpenRouter,
        xaiApiKey: ctx.model.apiStatus.xaiApiKey,
        googleApiKey: ctx.model.apiStatus.googleApiKey,
        openaiApiKey:
          markdownModel.openaiApiKeyOverride === undefined
            ? ctx.model.apiStatus.apiKey
            : markdownModel.openaiApiKeyOverride,
        anthropicApiKey: ctx.model.apiStatus.anthropicApiKey,
        openrouterApiKey: ctx.model.apiStatus.openrouterApiKey,
        openaiBaseUrlOverride: markdownModel.openaiBaseUrlOverride,
        ollamaBaseUrlOverride:
          markdownProvider === "ollama" ? markdownModel.openaiBaseUrlOverride : undefined,
        anthropicBaseUrlOverride: ctx.model.apiStatus.providerBaseUrls.anthropic,
        googleBaseUrlOverride: ctx.model.apiStatus.providerBaseUrls.google,
        xaiBaseUrlOverride: ctx.model.apiStatus.providerBaseUrls.xai,
        forceChatCompletions: markdownModel.forceChatCompletions,
        requestOptions: mergeRequestOptionsForProvider({
          provider: markdownProvider,
          openaiGlobalDefault: ctx.model.openaiRequestOptions,
          attemptOptions: markdownModel.requestOptions,
          openaiOverride: ctx.model.openaiRequestOptionsOverride,
          cliReasoningEffortOverride: ctx.model.cliReasoningEffortOverride,
        }),
        fetchImpl: ctx.io.fetch,
        retries: ctx.flags.retries,
        onRetry: createRetryLogger({
          stderr: ctx.io.stderr,
          verbose: ctx.flags.verbose,
          color: ctx.flags.verboseColor,
          modelId: markdownModel.llmModelId,
          env: ctx.io.envForRun,
        }),
        onUsage: ({ model: usedModel, provider, usage }) => {
          ctx.model.llmCalls.push({ provider, model: usedModel, usage, purpose: "markdown" });
        },
      })
    : null;
  const llmHtmlToMarkdown = markdownRequested ? llmConverters?.html : null;
  const markitdownHtmlToMarkdown: ConvertHtmlToMarkdown | null =
    markdownRequested && ctx.flags.preprocessMode !== "off" && hasUvxCli(ctx.io.env)
      ? async ({ html, timeoutMs }) => {
          const { markdown } = await convertToMarkdownWithMarkitdown({
            bytes: new TextEncoder().encode(html),
            filenameHint: "page.html",
            mediaTypeHint: "text/html",
            uvxCommand: ctx.io.envForRun.UVX_PATH,
            timeoutMs,
            env: ctx.io.env,
            execFileImpl: ctx.io.execFileImpl,
          });
          return { markdown, provider: "markitdown" as const };
        }
      : null;

  const convertHtmlToMarkdown: ConvertHtmlToMarkdown | null = markdownRequested
    ? async (args) => {
        const forceLlm = effectiveMarkdownMode === "llm";
        if (llmHtmlToMarkdown && (forceLlm || !ctx.flags.extractMode)) {
          try {
            return { markdown: await llmHtmlToMarkdown(args), provider: "llm" };
          } catch (error) {
            if (forceLlm || !markitdownHtmlToMarkdown) throw error;
          }
        }
        if (forceLlm) throw new CliError("error.markdownConverter");
        if (markitdownHtmlToMarkdown) return markitdownHtmlToMarkdown(args);
        if (ctx.flags.extractMode) throw new CliError("error.markdownConverterSetup");
        throw new CliError("error.markdownConverter");
      }
    : null;

  const convertTranscriptToMarkdown: ConvertTranscriptToMarkdown | null =
    transcriptMarkdownRequested && llmConverters !== null ? llmConverters.transcript : null;

  return {
    markdownRequested,
    transcriptMarkdownRequested,
    effectiveMarkdownMode,
    markdownProvider,
    convertHtmlToMarkdown,
    convertTranscriptToMarkdown,
  };
}
