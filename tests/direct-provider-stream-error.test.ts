import { expect, it } from "vitest";
import { streamDirectModel } from "../apps/chrome-extension/src/lib/direct-provider.js";

const providerSettings = {
  anthropic: {
    provider: "anthropic" as const,
    apiKeys: { anthropic: "test-key" },
    baseUrls: { anthropic: "https://provider.test" },
  },
  google: {
    provider: "google" as const,
    apiKeys: { google: "test-key" },
    baseUrls: { google: "https://provider.test" },
  },
  openai: {
    provider: "openai" as const,
    apiKeys: { openai: "test-key" },
    baseUrls: { openai: "https://provider.test" },
  },
};

async function readAssistant(model: string, provider: keyof typeof providerSettings, body: string) {
  const assistants = [];
  for await (const event of streamDirectModel({
    model,
    providerSettings: providerSettings[provider],
    system: "Help.",
    messages: [{ role: "user", content: "Look this up.", timestamp: 0 }],
    signal: new AbortController().signal,
    fetchImpl: async () => new Response(body, { status: 200 }),
  })) {
    if (event.type === "assistant") assistants.push(event.assistant);
  }
  return assistants;
}

it("fails an Anthropic stream when the provider sends an error event", async () => {
  const body = [
    `event: content_block_start\ndata: ${JSON.stringify({
      index: 0,
      content_block: { type: "tool_use", id: "tool-1", name: "lookup", input: {} },
    })}\n\n`,
    `event: content_block_delta\ndata: ${JSON.stringify({
      index: 0,
      delta: { type: "input_json_delta", partial_json: '{"q":' },
    })}\n\n`,
    `event: error\ndata: ${JSON.stringify({
      type: "error",
      error: { type: "overloaded_error", message: "Overloaded" },
    })}\n\n`,
  ].join("");

  await expect(readAssistant("anthropic/test-model", "anthropic", body)).rejects.toThrow(
    "Overloaded",
  );
});

it("fails a Google stream when the provider sends an error object", async () => {
  const body = `data: ${JSON.stringify({
    error: { code: 503, message: "Overloaded", status: "UNAVAILABLE" },
  })}\n\n`;

  await expect(readAssistant("google/test-model", "google", body)).rejects.toThrow("Overloaded");
});

it("fails an OpenAI-compatible stream when the provider sends an error object", async () => {
  const body = [
    `data: ${JSON.stringify({
      choices: [
        {
          delta: {
            tool_calls: [{ index: 0, id: "call-1", function: { name: "lookup", arguments: "{" } }],
          },
        },
      ],
    })}\n\n`,
    `data: ${JSON.stringify({ error: { message: "Overloaded", type: "server_error" } })}\n\n`,
  ].join("");

  await expect(readAssistant("openai/test-model", "openai", body)).rejects.toThrow("Overloaded");
});
