import { completeSimple } from "@earendil-works/pi-ai/compat";
export {
  resolveOpenAiClientConfig,
  type OpenAiClientConfigInput,
} from "../openai-client-config.js";
import { normalizeTokenUsage } from "../usage.js";
import { resolveOpenAiModel } from "./models.js";
import { completeOpenAiChatText, streamOpenAiChatText } from "./openai/chat-completions.js";
import { isOpenAiGpt6ModelId, isOpenAiResponsesTextModelId } from "./openai/request-options.js";
import { completeOpenAiResponsesText, streamOpenAiResponsesText } from "./openai/responses.js";
import { isApiOpenAiBaseUrl } from "./openai/transport.js";
import type {
  OpenAiStructuredOutput,
  OpenAiTextCompletionResult,
  OpenAiTextRequest,
  OpenAiTextStreamResult,
} from "./openai/types.js";
import { extractText, throwIfAssistantMessageFailed } from "./shared.js";

export { completeOpenAiDocument } from "./openai/responses.js";
export type { OpenAiStructuredOutput } from "./openai/types.js";

type TextRequest = Omit<OpenAiTextRequest, "fetchImpl"> & { fetchImpl?: typeof fetch };

function textTransport({ openaiConfig, modelId }: OpenAiTextRequest) {
  if (openaiConfig.isOpenRouter) return "chat";
  if (!isApiOpenAiBaseUrl(openaiConfig.baseURL)) return "sdk";
  if (
    openaiConfig.useChatCompletions &&
    (openaiConfig.requestOptions || isOpenAiGpt6ModelId(modelId))
  )
    return "chat";
  return isOpenAiResponsesTextModelId(modelId) ? "responses" : "sdk";
}

export async function completeOpenAiText({
  structuredOutput,
  fetchImpl = globalThis.fetch.bind(globalThis),
  ...options
}: TextRequest & {
  structuredOutput?: OpenAiStructuredOutput;
}): Promise<OpenAiTextCompletionResult> {
  const request = { ...options, fetchImpl };
  const { modelId, openaiConfig, context, temperature, maxOutputTokens, signal } = options;
  if (structuredOutput) {
    if (openaiConfig.isOpenRouter) {
      throw new Error(
        "Structured OpenAI Responses output requires an OpenAI-compatible Responses endpoint.",
      );
    }
    return completeOpenAiResponsesText({ ...request, structuredOutput });
  }
  const transport = textTransport(request);
  if (transport === "chat") return completeOpenAiChatText(request);
  if (transport === "responses") return completeOpenAiResponsesText(request);

  const model = resolveOpenAiModel({ modelId, context, openaiConfig });
  const result = await completeSimple(model, context, {
    ...(typeof temperature === "number" ? { temperature } : {}),
    ...(typeof maxOutputTokens === "number" ? { maxTokens: maxOutputTokens } : {}),
    apiKey: openaiConfig.apiKey,
    signal,
  });
  throwIfAssistantMessageFailed(result, `openai/${modelId}`);
  const text = extractText(result);
  if (!text) throw new Error(`LLM returned an empty summary (model openai/${modelId}).`);
  return { text, usage: normalizeTokenUsage(result.usage) };
}

export async function streamOpenAiText({
  fetchImpl = globalThis.fetch.bind(globalThis),
  ...options
}: TextRequest): Promise<OpenAiTextStreamResult | null> {
  const request = { ...options, fetchImpl };
  const transport = textTransport(request);
  if (transport === "chat") return streamOpenAiChatText(request);
  if (transport === "responses") return streamOpenAiResponsesText(request);
  return null;
}
