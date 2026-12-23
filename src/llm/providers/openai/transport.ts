import type { Context } from "@earendil-works/pi-ai";
import { normalizeOpenAiUsage } from "../../usage.js";
import type { OpenAiClientConfig } from "../types.js";
import type { OpenAiTextCompletionResult, OpenAiTextRequest } from "./types.js";

export async function postOpenAiJson(
  {
    openaiConfig,
    fetchImpl,
    signal,
  }: Pick<OpenAiTextRequest, "openaiConfig" | "fetchImpl" | "signal">,
  url: URL,
  payload: Record<string, unknown>,
  headers = buildOpenAiRequestHeaders(openaiConfig),
): Promise<Response> {
  const requestUrl = String(url);
  const response = await fetchImpl(requestUrl, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal,
  });
  if (!response.ok) {
    throw createOpenAiHttpError({
      baseUrl: requestUrl,
      status: response.status,
      bodyText: await response.text(),
      isOpenRouter: openaiConfig.isOpenRouter,
    });
  }
  return response;
}

export async function readOpenAiCompletion<Payload>(
  response: Response,
  modelId: string,
  extractText: (payload: Payload) => string,
): Promise<OpenAiTextCompletionResult> {
  const payload = JSON.parse(await response.text()) as Payload & { usage?: unknown };
  const text = extractText(payload);
  if (!text) throw new Error(`LLM returned an empty summary (model openai/${modelId}).`);
  return { text, usage: normalizeOpenAiUsage(payload.usage, modelId) };
}

export function isApiOpenAiBaseUrl(baseUrl: string | undefined): boolean {
  if (!baseUrl) return true;
  try {
    return new URL(baseUrl).host === "api.openai.com";
  } catch {
    return false;
  }
}

export function resolveOpenAiResponsesUrl(baseUrl: string): URL {
  const url = new URL(baseUrl);
  const path = url.pathname.replace(/\/$/, "");
  if (/\/responses$/.test(path)) {
    url.pathname = path;
    return url;
  }
  if (/\/v1$/.test(path)) {
    url.pathname = `${path}/responses`;
    return url;
  }
  url.pathname = `${path}/v1/responses`;
  return url;
}

export function resolveOpenAiChatCompletionsUrl(baseUrl: string): URL {
  const url = new URL(baseUrl);
  const path = url.pathname.replace(/\/$/, "");
  if (/\/chat\/completions$/.test(path)) {
    url.pathname = path;
    return url;
  }
  if (/\/v1$/.test(path)) {
    url.pathname = `${path}/chat/completions`;
    return url;
  }
  url.pathname = `${path}/v1/chat/completions`;
  return url;
}

type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export function contextToChatCompletionMessages(
  context: Context,
): Array<{ role: string; content: string | ChatContentPart[] }> {
  const messages: Array<{ role: string; content: string | ChatContentPart[] }> = [];
  const systemPrompt = context.systemPrompt?.trim();
  if (systemPrompt) {
    messages.push({ role: "system", content: systemPrompt });
  }
  for (const message of context.messages) {
    if (Array.isArray(message.content) && message.content.some((part) => part.type === "image")) {
      const content = message.content.flatMap<ChatContentPart>((part) => {
        if (part.type === "text") return [{ type: "text", text: part.text }];
        if (part.type === "image") {
          return [
            { type: "image_url", image_url: { url: `data:${part.mimeType};base64,${part.data}` } },
          ];
        }
        return [];
      });
      messages.push({ role: message.role, content });
      continue;
    }
    const content =
      typeof message.content === "string"
        ? message.content.trim()
        : Array.isArray(message.content)
          ? message.content
              .map((part) => (part.type === "text" ? part.text : ""))
              .join("")
              .trim()
          : "";
    if (!content) continue;
    messages.push({ role: message.role, content });
  }
  return messages;
}

export function contextToResponsesInput(context: Context): Array<{
  role: string;
  content: Array<
    | { type: "input_text"; text: string }
    | { type: "input_image"; image_url: string; detail: "auto" }
  >;
}> {
  return contextToChatCompletionMessages({
    systemPrompt: undefined,
    messages: context.messages,
  }).map((message) => ({
    role: message.role,
    content:
      typeof message.content === "string"
        ? [{ type: "input_text", text: message.content }]
        : message.content.map((part) =>
            part.type === "text"
              ? { type: "input_text", text: part.text }
              : { type: "input_image", image_url: part.image_url.url, detail: "auto" },
          ),
  }));
}

export function buildOpenAiRequestHeaders(
  openaiConfig: OpenAiClientConfig,
): Record<string, string> {
  return {
    "content-type": "application/json",
    authorization: `Bearer ${openaiConfig.apiKey}`,
    ...(openaiConfig.isOpenRouter
      ? {
          "HTTP-Referer": "https://github.com/steipete/summarize",
          "X-Title": "summarize",
        }
      : {}),
    ...(openaiConfig.extraHeaders ?? {}),
  };
}

export function createOpenAiHttpError({
  status,
  bodyText,
  isOpenRouter = false,
}: {
  baseUrl: string;
  status: number;
  bodyText: string;
  isOpenRouter?: boolean;
}): Error {
  const diagnostic = isOpenRouter ? extractOpenRouterErrorMessage(bodyText) : null;
  const message = `OpenAI API error (${status}).${diagnostic ? ` ${diagnostic}` : ""}`;
  const error = new Error(message);
  (error as { statusCode?: number }).statusCode = status;
  (error as { responseBody?: string }).responseBody = bodyText;
  return error;
}

function extractOpenRouterErrorMessage(bodyText: string): string | null {
  try {
    const payload = JSON.parse(bodyText) as { error?: unknown };
    if (!payload || typeof payload !== "object" || !payload.error) return null;
    if (typeof payload.error !== "object") return null;
    const message = (payload.error as { message?: unknown }).message;
    return typeof message === "string" && message.trim() ? message.trim() : null;
  } catch {
    return null;
  }
}
