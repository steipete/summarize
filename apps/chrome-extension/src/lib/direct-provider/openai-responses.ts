import type { AgentMessage } from "@steipete/summarize-core/runtime";
import {
  assistantMessage,
  messageText,
  parseSse,
  providerHttpError,
  safeJsonObject,
  type DirectStreamEvent,
  type ProviderStreamOptions,
} from "./shared";

function toResponseInput(messages: AgentMessage[]): Array<Record<string, unknown>> {
  return messages.flatMap((message): Array<Record<string, unknown>> => {
    if (
      message.role === "assistant" &&
      message.api === "openai-responses" &&
      message.openaiResponsesOutput?.length
    ) {
      return message.openaiResponsesOutput;
    }
    if (message.role === "toolResult") {
      return [
        { type: "function_call_output", call_id: message.toolCallId, output: messageText(message) },
      ];
    }
    const text = messageText(message);
    const items: Array<Record<string, unknown>> = text
      ? [{ role: message.role, content: text }]
      : [];
    if (message.role === "assistant") {
      for (const part of message.content) {
        if (part.type === "toolCall")
          items.push({
            type: "function_call",
            call_id: part.id,
            name: part.name,
            arguments: JSON.stringify(part.arguments),
          });
      }
    }
    return items;
  });
}

export async function* streamOpenAiResponses(
  options: ProviderStreamOptions,
): AsyncGenerator<DirectStreamEvent> {
  const response = await options.fetchImpl(`${options.config.baseUrl}/responses`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${options.config.apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: options.config.model,
      input: [{ role: "developer", content: options.system }, ...toResponseInput(options.messages)],
      store: false,
      include: ["reasoning.encrypted_content"],
      stream: true,
      max_output_tokens: options.maxTokens,
      ...(options.tools.length
        ? {
            tools: options.tools.map((tool) => ({
              type: "function",
              name: tool.name,
              description: tool.description,
              parameters: tool.parameters,
              strict: false,
            })),
          }
        : {}),
    }),
    signal: options.signal,
  });
  if (!response.ok) throw await providerHttpError(response, options.config);
  let text = "";
  let completed = false;
  let lengthLimited = false;
  const outputItems = new Map<number, Record<string, unknown>>();
  const calls = new Map<string, { id: string; name: string; arguments: string }>();
  for await (const event of parseSse(response)) {
    const payload = safeJsonObject(event.data);
    if (payload.type === "response.output_text.delta" && typeof payload.delta === "string") {
      text += payload.delta;
      yield { type: "text", text: payload.delta };
    }
    if (
      payload.type === "response.output_item.added" ||
      payload.type === "response.output_item.done"
    ) {
      const item = payload.item as Record<string, unknown> | undefined;
      if (payload.type === "response.output_item.done" && item) {
        outputItems.set(
          typeof payload.output_index === "number" ? payload.output_index : outputItems.size,
          item,
        );
      }
      if (item?.type === "function_call" && typeof item.id === "string") {
        calls.set(item.id, {
          id: String(item.call_id),
          name: String(item.name),
          arguments: typeof item.arguments === "string" ? item.arguments : "",
        });
      }
    }
    if (
      payload.type === "response.function_call_arguments.delta" &&
      typeof payload.item_id === "string" &&
      typeof payload.delta === "string"
    ) {
      const call = calls.get(payload.item_id);
      if (call) call.arguments += payload.delta;
    }
    const result = payload.response as
      | { output?: Array<Record<string, unknown>>; incomplete_details?: { reason?: string } }
      | undefined;
    if (
      payload.type === "response.completed" ||
      (payload.type === "response.incomplete" &&
        result?.incomplete_details?.reason === "max_output_tokens")
    ) {
      completed = true;
      lengthLimited = payload.type === "response.incomplete";
      if (Array.isArray(result?.output)) {
        outputItems.clear();
        result.output.forEach((item, index) => outputItems.set(index, item));
      }
    }
    if (
      payload.type === "error" ||
      payload.type === "response.failed" ||
      (payload.type === "response.incomplete" && !lengthLimited)
    ) {
      throw new Error(`OpenAI stream did not complete (${payload.type}).`);
    }
  }
  if (!completed) throw new Error("OpenAI stream ended before response.completed.");
  const toolCalls = (lengthLimited ? [] : [...calls.values()]).map((call) => ({
    type: "toolCall" as const,
    id: call.id,
    name: call.name,
    arguments: safeJsonObject(call.arguments),
  }));
  yield {
    type: "assistant",
    assistant: {
      ...assistantMessage(options.config, text, toolCalls),
      ...(lengthLimited ? { stopReason: "length" as const } : {}),
      api: "openai-responses",
      openaiResponsesOutput: [...outputItems.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, item]) => item)
        .filter((item) => !lengthLimited || item.type !== "function_call"),
    },
  };
}
