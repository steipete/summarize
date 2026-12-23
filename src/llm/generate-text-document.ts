import { createUnsupportedFunctionalityError } from "./errors.js";
import {
  isGoogleEmptySummaryError,
  resolveGoogleEmptyResponseFallbackModelId,
} from "./generate-text-shared.js";
import type { LlmRequestOptions } from "./generate-text-types.js";
import type { ParsedModelId } from "./model-id.js";
import type { Prompt } from "./prompt.js";
import {
  resolveOpenAiCompatibleClientConfigForProvider,
  supportsDocumentAttachments,
} from "./provider-capabilities.js";
import {
  completeAnthropicDocument,
  normalizeAnthropicModelAccessError,
} from "./providers/anthropic.js";
import { completeGoogleDocument } from "./providers/google.js";
import { completeOpenAiDocument } from "./providers/openai.js";
import type { LlmTokenUsage } from "./types.js";

type DocumentResult = {
  text: string;
  canonicalModelId: string;
  provider: ParsedModelId["provider"];
  usage: LlmTokenUsage | null;
};

export async function maybeGenerateDocumentText(
  options: Omit<LlmRequestOptions, "modelId" | "apiKeys"> & {
    parsed: ParsedModelId;
    apiKeys: Omit<LlmRequestOptions["apiKeys"], "xaiApiKey">;
    prompt: Prompt;
    retryWithModelId: (modelId: string) => Promise<DocumentResult>;
  },
): Promise<DocumentResult | null> {
  const { parsed, apiKeys, prompt, temperature, retryWithModelId } = options;
  const attachments = prompt.attachments ?? [];
  const documentAttachment =
    attachments.find((attachment) => attachment.kind === "document") ?? null;
  if (!documentAttachment) return null;
  if (attachments.length !== 1) {
    throw new Error("Internal error: document attachments cannot be combined with other inputs.");
  }
  if (!supportsDocumentAttachments(parsed.provider)) {
    throw createUnsupportedFunctionalityError(
      `document attachments are not supported for ${parsed.provider}/... models`,
    );
  }

  const request = {
    modelId: parsed.model,
    promptText: prompt.userText,
    document: documentAttachment,
    maxOutputTokens: options.maxOutputTokens,
    timeoutMs: options.timeoutMs,
    fetchImpl: options.fetchImpl,
  };
  const resultForModel = ({
    text,
    usage,
  }: Pick<DocumentResult, "text" | "usage">): DocumentResult => ({
    text,
    canonicalModelId: parsed.canonical,
    provider: parsed.provider,
    usage,
  });

  if (parsed.provider === "anthropic") {
    const apiKey = apiKeys.anthropicApiKey;
    if (!apiKey) throw new Error("Missing ANTHROPIC_API_KEY for anthropic/... model");
    try {
      return resultForModel(
        await completeAnthropicDocument({
          ...request,
          apiKey,
          system: prompt.system,
          reasoningEffort: options.requestOptions?.reasoningEffort,
          anthropicBaseUrlOverride: options.anthropicBaseUrlOverride,
        }),
      );
    } catch (error) {
      const normalized = normalizeAnthropicModelAccessError(error, parsed.model);
      throw normalized ?? error;
    }
  }

  if (parsed.provider === "openai") {
    const openaiConfig = resolveOpenAiCompatibleClientConfigForProvider({
      provider: "openai",
      openaiApiKey: apiKeys.openaiApiKey,
      openrouterApiKey: apiKeys.openrouterApiKey,
      forceOpenRouter: options.forceOpenRouter,
      openaiBaseUrlOverride: options.openaiBaseUrlOverride,
      forceChatCompletions: options.forceChatCompletions,
      requestOptions: options.requestOptions,
    });
    return resultForModel(await completeOpenAiDocument({ ...request, openaiConfig, temperature }));
  }

  if (parsed.provider === "google") {
    const apiKey = apiKeys.googleApiKey;
    if (!apiKey) {
      throw new Error(
        "Missing GEMINI_API_KEY (or GOOGLE_GENERATIVE_AI_API_KEY / GOOGLE_API_KEY) for google/... model",
      );
    }
    try {
      return resultForModel(
        await completeGoogleDocument({
          ...request,
          apiKey,
          temperature,
          googleBaseUrlOverride: options.googleBaseUrlOverride,
        }),
      );
    } catch (error) {
      const fallbackModelId =
        isGoogleEmptySummaryError(error) &&
        resolveGoogleEmptyResponseFallbackModelId(parsed.canonical);
      if (!fallbackModelId) throw error;
      return retryWithModelId(fallbackModelId);
    }
  }

  return null;
}
