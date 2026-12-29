import type { AssistantMessage, Context } from "@earendil-works/pi-ai";
import { streamSimple } from "@earendil-works/pi-ai/compat";
import { createUnsupportedFunctionalityError } from "./errors.js";
import {
  resolveEffectiveTemperature,
  streamUsageWithTimeout,
  withTimeoutFallback,
} from "./generate-text-shared.js";
import type { LlmRequestOptions } from "./generate-text-types.js";
import { parseModelForRequest, type LlmProvider } from "./model-id.js";
import {
  getGatewayProviderProfile,
  isOpenAiCompatibleProvider,
  resolveOpenAiCompatibleClientConfigForProvider,
  supportsStreaming,
} from "./provider-capabilities.js";
import {
  normalizeAnthropicModelAccessError,
  normalizeAnthropicPayload,
  prepareAnthropicReasoning,
} from "./providers/anthropic.js";
import { normalizeGoogleAssistantError } from "./providers/google.js";
import { enableMinimaxReasoningSplit } from "./providers/minimax.js";
import {
  resolveAnthropicModel,
  resolveGoogleModel,
  resolveOpenAiModel,
  resolveOpenAiCompatibleGatewayModel,
  resolveXaiModel,
} from "./providers/models.js";
import { completeOpenAiText, streamOpenAiText } from "./providers/openai.js";
import {
  isOpenAiGpt6ModelId,
  validateOpenAiRequestOptions,
} from "./providers/openai/request-options.js";
import { isApiOpenAiBaseUrl } from "./providers/openai/transport.js";
import { extractText } from "./providers/shared.js";
import type { LlmTokenUsage } from "./types.js";

// i18n-ignore: Stable stream error used to preserve the first deadline failure.
const TIMEOUT_MESSAGE = "LLM request timed out";

const APPEND_ONLY_ORIGINS = new Set([
  "https://api.anthropic.com",
  "https://api.openai.com",
  "https://generativelanguage.googleapis.com",
  "https://openrouter.ai",
]);

// Gateways can resend text over the same protocols, so only the official endpoints qualify.
function isAppendOnlyEndpoint(baseUrl: string): boolean {
  return APPEND_ONLY_ORIGINS.has(URL.parse(baseUrl)?.origin ?? "");
}

export type StreamTextWithContextArgs = LlmRequestOptions & {
  context: Context;
};

export type StreamTextResult = {
  textStream: AsyncIterable<string>;
  /** Every chunk is new text. When false, a chunk may resend text that was already streamed. */
  appendOnly: boolean;
  canonicalModelId: string;
  provider: LlmProvider;
  usage: Promise<LlmTokenUsage | null>;
  finalText: Promise<string | null>;
  lastError: () => unknown;
};

function resolveStreamCompletion(
  stream: { result: () => Promise<AssistantMessage> },
  timeoutMs: number,
): Pick<StreamTextResult, "usage" | "finalText"> {
  const result = stream.result();
  return {
    usage: streamUsageWithTimeout({ result, timeoutMs }),
    finalText: withTimeoutFallback({
      promise: result.then((message) => extractText(message) || null).catch(() => null),
      timeoutMs,
      fallback: null,
    }),
  };
}

function captureFinalText(textStream: AsyncIterable<string>): {
  textStream: AsyncIterable<string>;
  finalText: Promise<string | null>;
} {
  let resolveFinalText: (value: string | null) => void = () => {};
  const finalText = new Promise<string | null>((resolve) => {
    resolveFinalText = resolve;
  });
  return {
    textStream: {
      async *[Symbol.asyncIterator]() {
        let collected = "";
        try {
          for await (const chunk of textStream) {
            collected += chunk;
            yield chunk;
          }
        } finally {
          resolveFinalText(collected.trim() || null);
        }
      },
    },
    finalText,
  };
}

function createTimedTextStream({
  textStream,
  timeoutMs,
  controller,
  setLastError,
}: {
  textStream: AsyncIterable<string>;
  timeoutMs: number;
  controller: AbortController;
  setLastError: (error: unknown) => void;
}): AsyncIterable<string> {
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  const startedAtMs = Date.now();
  const timeoutError = new Error(TIMEOUT_MESSAGE);
  const markTimedOut = () => {
    setLastError(timeoutError);
    controller.abort();
    return timeoutError;
  };
  return {
    async *[Symbol.asyncIterator]() {
      // The controller must also abort when the consumer pauses between chunks.
      timeoutId ??= setTimeout(markTimedOut, timeoutMs);
      const iterator = textStream[Symbol.asyncIterator]();
      try {
        while (true) {
          let result: IteratorResult<string>;
          try {
            result = await withRequestDeadline(
              iterator.next(),
              timeoutMs - (Date.now() - startedAtMs),
              markTimedOut,
            );
          } catch (error) {
            setLastError(error);
            throw error;
          }
          if (result.done) break;
          yield result.value;
        }
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
        timeoutId = null;
        // A stalled producer may never finish cleanup. Preserve the stream's original outcome.
        void Promise.resolve(iterator.return?.()).catch(() => {});
      }
    },
  };
}

async function withRequestDeadline<T>(
  promise: Promise<T>,
  timeoutMs: number,
  expire: () => Error,
): Promise<T> {
  if (timeoutMs <= 0) throw expire();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(expire()), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function collectTextDeltas({
  stream,
  onError,
}: {
  stream: AsyncIterable<{ type: string; delta?: string; error?: unknown }>;
  onError: (error: unknown) => void;
}): AsyncIterable<string> {
  return {
    async *[Symbol.asyncIterator]() {
      for await (const event of stream) {
        if (event.type === "text_delta" && typeof event.delta === "string") {
          yield event.delta;
        }
        if (event.type === "error") {
          onError(event.error);
          break;
        }
      }
    },
  };
}

export async function streamTextWithContext({
  modelId,
  apiKeys,
  context,
  temperature,
  maxOutputTokens,
  timeoutMs,
  fetchImpl,
  forceOpenRouter,
  openaiBaseUrlOverride,
  anthropicBaseUrlOverride,
  googleBaseUrlOverride,
  xaiBaseUrlOverride,
  ollamaBaseUrlOverride,
  forceChatCompletions,
  requestOptions,
}: StreamTextWithContextArgs): Promise<StreamTextResult> {
  const parsed = parseModelForRequest(modelId, anthropicBaseUrlOverride);
  validateOpenAiRequestOptions(parsed.provider, parsed.model, requestOptions);
  const providerProfile = getGatewayProviderProfile(parsed.provider);
  if (!supportsStreaming(parsed.provider)) {
    throw createUnsupportedFunctionalityError(
      `streaming is not supported for ${parsed.provider}/... models`,
    );
  }
  const effectiveTemperature = resolveEffectiveTemperature({
    provider: parsed.provider,
    model: parsed.model,
    temperature,
    reasoningEffort: requestOptions?.reasoningEffort,
  });
  const controller = new AbortController();
  let lastError: unknown = null;
  const setLastError = (error: unknown) => {
    if ((lastError as Error | null)?.message === TIMEOUT_MESSAGE) return;
    lastError = error;
  };

  const timedStream = (textStream: AsyncIterable<string>) =>
    createTimedTextStream({ textStream, timeoutMs, controller, setLastError });
  const streamSimpleText = (
    model: Parameters<typeof streamSimple>[0],
    options: Parameters<typeof streamSimple>[2],
    {
      appendOnly = false,
      normalizeError = (error) => error,
    }: { appendOnly?: boolean; normalizeError?: (error: unknown) => unknown } = {},
  ): StreamTextResult => {
    const stream = streamSimple(model, context, {
      ...(typeof effectiveTemperature === "number" ? { temperature: effectiveTemperature } : {}),
      ...(typeof maxOutputTokens === "number" ? { maxTokens: maxOutputTokens } : {}),
      ...options,
      signal: controller.signal,
    });
    return {
      textStream: timedStream(
        collectTextDeltas({
          stream,
          onError: (error) => {
            lastError = normalizeError(error);
          },
        }),
      ),
      appendOnly,
      canonicalModelId: parsed.canonical,
      provider: parsed.provider,
      ...resolveStreamCompletion(stream, timeoutMs),
      lastError: () => lastError,
    };
  };

  try {
    if (providerProfile.execution === "simple") {
      const apiKey = apiKeys.xaiApiKey;
      if (!apiKey) throw new Error("Missing XAI_API_KEY for xai/... model");
      const model = resolveXaiModel({
        modelId: parsed.model,
        context,
        xaiBaseUrlOverride,
      });
      return streamSimpleText(model, { apiKey });
    }

    if (providerProfile.execution === "google") {
      const apiKey = apiKeys.googleApiKey;
      if (!apiKey) {
        throw new Error(
          "Missing GEMINI_API_KEY (or GOOGLE_GENERATIVE_AI_API_KEY / GOOGLE_API_KEY) for google/... model",
        );
      }
      const model = resolveGoogleModel({
        modelId: parsed.model,
        context,
        googleBaseUrlOverride,
      });
      return streamSimpleText(
        model,
        { apiKey },
        {
          appendOnly: isAppendOnlyEndpoint(model.baseUrl),
          normalizeError: (error) =>
            normalizeGoogleAssistantError(
              error as { stopReason?: string; errorMessage?: string },
              parsed.model,
            ) ?? error,
        },
      );
    }

    if (providerProfile.execution === "anthropic") {
      const apiKey = apiKeys.anthropicApiKey;
      if (!apiKey) throw new Error("Missing ANTHROPIC_API_KEY for anthropic/... model");
      const { model: baseModel, isSyntheticCustomGateway } = resolveAnthropicModel({
        modelId: parsed.model,
        context,
        anthropicBaseUrlOverride,
      });
      const { model, reasoning } = prepareAnthropicReasoning({
        baseModel,
        isSyntheticCustomGateway,
        reasoningEffort: requestOptions?.reasoningEffort,
      });
      return streamSimpleText(
        model,
        { apiKey, ...(reasoning ? { reasoning } : {}), onPayload: normalizeAnthropicPayload },
        {
          appendOnly: isAppendOnlyEndpoint(model.baseUrl),
          normalizeError: (error) =>
            normalizeAnthropicModelAccessError(error, parsed.model) ?? error,
        },
      );
    }

    const provider = parsed.provider;
    if (provider === "openai" || isOpenAiCompatibleProvider(provider)) {
      const openaiConfig = resolveOpenAiCompatibleClientConfigForProvider({
        provider,
        openaiApiKey: apiKeys.openaiApiKey,
        openrouterApiKey: apiKeys.openrouterApiKey,
        forceOpenRouter,
        openaiBaseUrlOverride:
          parsed.provider === "ollama"
            ? (ollamaBaseUrlOverride ?? openaiBaseUrlOverride)
            : openaiBaseUrlOverride,
        forceChatCompletions,
        requestOptions,
      });
      if (
        provider === "openai" &&
        (openaiConfig.isOpenRouter ||
          requestOptions ||
          (isOpenAiGpt6ModelId(parsed.model) && isApiOpenAiBaseUrl(openaiConfig.baseURL)))
      ) {
        const request = {
          modelId: parsed.model,
          openaiConfig,
          context,
          temperature: effectiveTemperature,
          maxOutputTokens,
          signal: controller.signal,
          fetchImpl,
        };
        const stream = await withRequestDeadline(streamOpenAiText(request), timeoutMs, () => {
          const error = new Error(TIMEOUT_MESSAGE);
          setLastError(error);
          controller.abort();
          return error;
        });
        const result = stream ?? (await completeOpenAiText(request));
        const captured =
          "textStream" in result
            ? captureFinalText(result.textStream)
            : {
                textStream: {
                  async *[Symbol.asyncIterator]() {
                    yield result.text;
                  },
                },
                finalText: Promise.resolve(result.text.trim() || null),
              };
        return {
          textStream: timedStream(captured.textStream),
          appendOnly: isAppendOnlyEndpoint(openaiConfig.baseURL ?? "https://api.openai.com/v1"),
          canonicalModelId: result.resolvedModelId
            ? `${provider}/${result.resolvedModelId}`
            : parsed.canonical,
          provider,
          usage: Promise.resolve(result.usage),
          finalText: captured.finalText,
          lastError: () => lastError,
        };
      }
      const model = isOpenAiCompatibleProvider(provider)
        ? resolveOpenAiCompatibleGatewayModel({
            provider,
            modelId: parsed.model,
            context,
            openaiConfig,
          })
        : resolveOpenAiModel({ modelId: parsed.model, context, openaiConfig });
      return streamSimpleText(model, {
        ...(parsed.provider === "minimax" ? { onPayload: enableMinimaxReasoningSplit } : {}),
        apiKey: openaiConfig.apiKey,
      });
    }

    throw new Error(`Unknown provider ${parsed.provider}`);
  } catch (error) {
    if (parsed.provider === "anthropic") {
      const normalized = normalizeAnthropicModelAccessError(error, parsed.model);
      if (normalized) throw normalized;
    }
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error(TIMEOUT_MESSAGE);
    }
    throw error;
  }
}
