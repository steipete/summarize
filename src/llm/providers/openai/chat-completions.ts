import { validateAnthropicEffort } from "../../anthropic-catalog.js";
import { normalizeOpenAiUsage } from "../../usage.js";
import { buildOpenAiChatRequestOptions, isOpenAiGpt6ModelId } from "./request-options.js";
import { createOpenAiSseError, createOpenAiTextStream } from "./sse.js";
import {
  contextToChatCompletionMessages,
  postOpenAiJson,
  readOpenAiCompletion,
  resolveOpenAiChatCompletionsUrl,
} from "./transport.js";
import type {
  OpenAiTextCompletionResult,
  OpenAiTextRequest,
  OpenAiTextStreamResult,
} from "./types.js";

function buildChatCompletionRequestOptions(request: OpenAiTextRequest): Record<string, unknown> {
  const options = buildOpenAiChatRequestOptions(request.openaiConfig.requestOptions);
  if (!request.openaiConfig.isOpenRouter || !("reasoning_effort" in options)) return options;
  const { reasoning_effort, ...rest } = options;
  return {
    ...rest,
    ...(typeof reasoning_effort === "string" ? { reasoning: { effort: reasoning_effort } } : {}),
  };
}

const acceptedChatCompletionFinishReasons: readonly string[] = [
  "stop",
  "end",
  "length",
  "function_call",
  "tool_calls",
] as const;

function validateChatCompletionFinishReason(finishReason: unknown): void {
  if (
    typeof finishReason === "string" &&
    finishReason.length > 0 &&
    !acceptedChatCompletionFinishReasons.includes(finishReason)
  ) {
    throw new Error(`Provider finish_reason: ${finishReason}`);
  }
}

function extractChatCompletionText(payload: {
  choices?: Array<{
    finish_reason?: unknown;
    message?: {
      content?: unknown;
    };
  }>;
}): string {
  const choices = Array.isArray(payload.choices) ? payload.choices : [];
  validateChatCompletionFinishReason(choices[0]?.finish_reason);
  const content = choices[0]?.message?.content;
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      if (!part || typeof part !== "object") return "";
      const record = part as Record<string, unknown>;
      return typeof record.text === "string" ? record.text : "";
    })
    .join("")
    .trim();
}

function requestChatCompletion(request: OpenAiTextRequest, stream = false) {
  const { modelId, context, openaiConfig, maxOutputTokens, temperature } = request;
  if (openaiConfig.isOpenRouter && modelId.startsWith("anthropic/")) {
    validateAnthropicEffort(modelId, openaiConfig.requestOptions?.reasoningEffort, "chat");
  }
  const url = resolveOpenAiChatCompletionsUrl(openaiConfig.baseURL ?? "https://api.openai.com/v1");
  return postOpenAiJson(request, url, {
    model: modelId,
    messages: contextToChatCompletionMessages(context),
    ...buildChatCompletionRequestOptions(request),
    ...(stream ? { stream: true, stream_options: { include_usage: true } } : {}),
    ...(typeof maxOutputTokens === "number"
      ? isOpenAiGpt6ModelId(modelId) && !openaiConfig.isOpenRouter
        ? { max_completion_tokens: maxOutputTokens }
        : { max_tokens: maxOutputTokens }
      : {}),
    ...(typeof temperature === "number" ? { temperature } : {}),
  });
}

export async function completeOpenAiChatText(
  request: OpenAiTextRequest,
): Promise<OpenAiTextCompletionResult> {
  const { modelId } = request;
  const response = await requestChatCompletion(request);
  const result = await readOpenAiCompletion(response, modelId, extractChatCompletionText);
  return { ...result, resolvedModelId: modelId };
}

export async function streamOpenAiChatText(
  request: OpenAiTextRequest,
): Promise<OpenAiTextStreamResult> {
  const { modelId } = request;
  const response = await requestChatCompletion(request, true);
  return createOpenAiTextStream(
    response,
    modelId,
    (event) => {
      if (event.error) throw createOpenAiSseError(event);
      const choices = Array.isArray(event.choices) ? event.choices : [];
      const finishReason = choices[0]?.finish_reason;
      const terminal = typeof finishReason === "string" && finishReason.length > 0;
      validateChatCompletionFinishReason(finishReason);
      const delta = choices[0]?.delta;
      const content =
        delta && typeof delta === "object" ? (delta as { content?: unknown }).content : null;
      return {
        terminal,
        ...(event.usage ? { usage: normalizeOpenAiUsage(event.usage, modelId) } : {}),
        ...(typeof content === "string" ? { text: content } : {}),
      };
    },
    "OpenAI Chat stream ended without finish_reason.",
  );
}
