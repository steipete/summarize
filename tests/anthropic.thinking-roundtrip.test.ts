import type { AgentAssistantMessage } from "@steipete/summarize-core/runtime";
import { expect, it } from "vitest";
import { streamDirectModel } from "../apps/chrome-extension/src/lib/direct-provider.js";

it("preserves signed and redacted thinking through a tool round trip", async () => {
  const providerSettings = {
    provider: "anthropic" as const,
    apiKeys: { anthropic: "test-key" },
    baseUrls: {},
  };
  const events = [
    ["content_block_start", { index: 0, content_block: { type: "thinking", thinking: "" } }],
    [
      "content_block_delta",
      { index: 0, delta: { type: "signature_delta", signature: "signed-block" } },
    ],
    [
      "content_block_start",
      { index: 1, content_block: { type: "redacted_thinking", data: "opaque-block" } },
    ],
    [
      "content_block_start",
      { index: 2, content_block: { type: "tool_use", id: "tool-1", name: "lookup", input: {} } },
    ],
    ["content_block_delta", { index: 2, delta: { type: "input_json_delta", partial_json: "{}" } }],
    ["message_stop", {}],
  ];
  let assistant: AgentAssistantMessage | undefined;
  for await (const event of streamDirectModel({
    model: "auto",
    providerSettings,
    system: "Help.",
    messages: [{ role: "user", content: "Look this up.", timestamp: 0 }],
    signal: new AbortController().signal,
    fetchImpl: async () =>
      new Response(
        events
          .map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
          .join(""),
      ),
  })) {
    if (event.type === "assistant") assistant = event.assistant;
  }
  expect(assistant?.content).toEqual([
    { type: "thinking", thinking: "", thinkingSignature: "signed-block" },
    { type: "thinking", thinking: "opaque-block", redacted: true },
    { type: "toolCall", id: "tool-1", name: "lookup", arguments: {} },
  ]);
  let body: Record<string, unknown> = {};
  for await (const _event of streamDirectModel({
    model: "auto",
    providerSettings,
    system: "Help.",
    messages: [assistant!],
    signal: new AbortController().signal,
    fetchImpl: async (_input, init) => {
      body = JSON.parse(String(init?.body));
      return new Response("");
    },
  })) {
    /* consume */
  }
  expect(body.messages).toEqual([
    {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "", signature: "signed-block" },
        { type: "redacted_thinking", data: "opaque-block" },
        { type: "tool_use", id: "tool-1", name: "lookup", input: {} },
      ],
    },
  ]);
});
