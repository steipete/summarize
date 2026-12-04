import type { AssistantMessage, Context } from "@earendil-works/pi-ai";
import { streamSimple } from "@earendil-works/pi-ai/compat";
import { createUnsupportedFunctionalityError } from "./errors.js";
import {
  resolveEffectiveTemperature,
  streamUsageWithTimeout,
  withTimeoutFallback,
} from "./generate-text-shared.js";
import type { LlmRequestOptions } from "./generate-text-types.js";
import { parseGatewayStyleModelId } from "./model-id.js";
import type { LlmProvider } from "./model-id.js";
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
  validateOpenAiReasoningEffort,
} from "./providers/openai/request-options.js";
import { isApiOpenAiBaseUrl } from "./providers/openai/transport.js";
import { extractText } from "./providers/shared.js";
import type { OpenAiClientConfig } from "./providers/types.js";
import type { LlmTokenUsage } from "./types.js";

export type StreamTextWithContextArgs = LlmRequestOptions & {
  context: Context;
};

export type StreamTextResult = {
  textStream: AsyncIterable<string>;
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
  const timeoutError = new Error("LLM request timed out");
  const markTimedOut = () => {
    setLastError(timeoutError);
    controller.abort();
  };
  const startTimeout = () => {
    if (timeoutId) return;
    timeoutId = setTimeout(markTimedOut, timeoutMs);
  };
  const stopTimeout = () => {
    if (!timeoutId) return;
    clearTimeout(timeoutId);
    timeoutId = null;
  };
  const nextWithDeadline = async <T>(promise: Promise<T>): Promise<T> => {
    const elapsed = Date.now() - startedAtMs;
    const remaining = timeoutMs - elapsed;
    if (remaining <= 0) {
      markTimedOut();
      throw timeoutError;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            markTimedOut();
            reject(timeoutError);
          }, remaining);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  return {
    async *[Symbol.asyncIterator]() {
      startTimeout();
      const iterator = textStream[Symbol.asyncIterator]();
      try {
        while (true) {
          let result: IteratorResult<string>;
          try {
            result = await nextWithDeadline(iterator.next());
          } catch (error) {
            setLastError(error);
            throw error;
          }
          if (result.done) break;
          yield result.value;
        }
      } finally {
        stopTimeout();
        if (typeof iterator.return === "function") {
          const cleanup = iterator.return();
          const cleanupPromise =
            typeof cleanup === "undefined" ? undefined : (cleanup as Promise<unknown>);
          if (typeof cleanupPromise?.catch === "function") {
            void cleanupPromise.catch(() => {});
          }
        }
      }
    },
  };
}

async function withRequestDeadline<T>({
  promise,
  timeoutMs,
  controller,
  setLastError,
}: {
  promise: Promise<T>;
  timeoutMs: number;
  controller: AbortController;
  setLastError: (error: unknown) => void;
}): Promise<T> {
  const timeoutError = new Error("LLM request timed out");
  if (timeoutMs <= 0) {
    setLastError(timeoutError);
    controller.abort();
    throw timeoutError;
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          setLastError(timeoutError);
          controller.abort();
          reject(timeoutError);
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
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
  const parsed = parseGatewayStyleModelId(modelId);
  validateOpenAiReasoningEffort(parsed.provider, parsed.model, requestOptions);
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
    if (
      (lastError as Error | null)?.message ===
      /* i18n-ignore: Stable LLM timeout error, before UI formatting. */ "LLM request timed out"
    )
      return;
    lastError = error;
  };

  const streamSimpleText = (
    model: Parameters<typeof streamSimple>[0],
    options: Parameters<typeof streamSimple>[2],
    normalizeError: (error: unknown) => unknown = (error) => error,
  ): StreamTextResult => {
    const stream = streamSimple(model, context, {
      ...(typeof effectiveTemperature === "number" ? { temperature: effectiveTemperature } : {}),
      ...(typeof maxOutputTokens === "number" ? { maxTokens: maxOutputTokens } : {}),
      ...options,
      signal: controller.signal,
    });
    return {
      textStream: createTimedTextStream({
        textStream: collectTextDeltas({
          stream,
          onError: (error) => {
            lastError = normalizeError(error);
          },
        }),
        timeoutMs,
        controller,
        setLastError,
      }),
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
        (error) =>
          normalizeGoogleAssistantError(
            error as { stopReason?: string; errorMessage?: string },
            parsed.model,
          ) ?? error,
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
        (error) => normalizeAnthropicModelAccessError(error, parsed.model) ?? error,
      );
    }

    if (
      providerProfile.execution === "openai-http" ||
      isOpenAiCompatibleProvider(parsed.provider)
    ) {
      const provider = parsed.provider as "openai" | "zai" | "nvidia" | "minimax" | "ollama";
      const openaiConfig: OpenAiClientConfig = resolveOpenAiCompatibleClientConfigForProvider({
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
        parsed.provider === "openai" &&
        (openaiConfig.isOpenRouter ||
          requestOptions ||
          (isOpenAiGpt6ModelId(parsed.model) &&
            !openaiConfig.isOpenRouter &&
            isApiOpenAiBaseUrl(openaiConfig.baseURL)))
      ) {
        if (parsed.provider === "openai") {
          const streamResult = await withRequestDeadline({
            promise: streamOpenAiText({
              modelId: parsed.model,
              openaiConfig,
              context,
              temperature: effectiveTemperature,
              maxOutputTokens,
              signal: controller.signal,
              fetchImpl,
            }),
            timeoutMs,
            controller,
            setLastError,
          });
          if (streamResult) {
            const captured = captureFinalText(streamResult.textStream);
            return {
              textStream: createTimedTextStream({
                textStream: captured.textStream,
                timeoutMs,
                controller,
                setLastError,
              }),
              canonicalModelId: streamResult.resolvedModelId
                ? `${parsed.provider}/${streamResult.resolvedModelId}`
                : parsed.canonical,
              provider: parsed.provider,
              usage: streamResult.usage,
              finalText: captured.finalText,
              lastError: () => lastError,
            };
          }
        }
        const result = await completeOpenAiText({
          modelId: parsed.model,
          openaiConfig,
          context,
          temperature: effectiveTemperature,
          maxOutputTokens,
          signal: controller.signal,
          fetchImpl,
        });
        return {
          textStream: createTimedTextStream({
            textStream: {
              async *[Symbol.asyncIterator]() {
                yield result.text;
              },
            },
            timeoutMs,
            controller,
            setLastError,
          }),
          canonicalModelId: result.resolvedModelId
            ? `${parsed.provider}/${result.resolvedModelId}`
            : parsed.canonical,
          provider: parsed.provider,
          usage: Promise.resolve(result.usage),
          finalText: Promise.resolve(result.text.trim() || null),
          lastError: () => lastError,
        };
      }
      const model = isOpenAiCompatibleProvider(parsed.provider)
        ? resolveOpenAiCompatibleGatewayModel({
            provider: parsed.provider,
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
      throw new Error("LLM request timed out");
    }
    throw error;
  }
}
