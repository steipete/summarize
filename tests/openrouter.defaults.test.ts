import { expect, it, vi } from "vitest";
import {
  resolveDirectModel,
  resolveDirectProviderForModel,
  streamDirectModel,
} from "../apps/chrome-extension/src/lib/direct-provider.js";
import { parseRequestedModelId } from "../src/model-spec.js";
import { createMarkdownConverters } from "../src/run/flows/url/markdown.js";
import type { UrlFlowContext } from "../src/run/flows/url/types.js";
import { discardStream } from "./helpers/streams.js";

const settings = {
  provider: "openrouter" as const,
  apiKeys: { openrouter: "test-router" },
  baseUrls: {},
};
const endpoint = "https://openrouter.ai/api/v1/chat/completions";

it.each(["auto", "gpt-fast", "openrouter/auto"])(
  "resolves %s to the supported OpenRouter default",
  (model) => {
    expect(resolveDirectModel(model, settings).model).toBe("openai/gpt-6-luna");
  },
);

it.each(["free", "openai/Free", "ollama/free"])("routes %s through OpenRouter", (model) => {
  expect(resolveDirectProviderForModel(model, "github")).toBe("openrouter");
  expect(resolveDirectModel(model, { ...settings, provider: "github" })).toMatchObject({
    provider: "openrouter",
    model: "openrouter/free",
    apiKey: "test-router",
  });
});

it("rejects a retired prefix even for the free model", () => {
  expect(() => resolveDirectModel("github/free", settings)).toThrow("retired");
  expect(() => resolveDirectProviderForModel("github-copilot/free", "openrouter")).toThrow(
    "retired",
  );
});

it("keeps explicit Direct pins and custom OpenRouter endpoints unchanged", () => {
  expect(resolveDirectModel("openrouter/openai/gpt-5-mini", settings).model).toBe(
    "openai/gpt-5-mini",
  );
  expect(
    resolveDirectModel("auto", {
      ...settings,
      baseUrls: { openrouter: "https://gateway.test/v1/" },
    }),
  ).toMatchObject({ model: "openai/gpt-5-mini", baseUrl: "https://gateway.test/v1" });
});

it("uses the new OpenRouter Direct default and sends tool calls with reasoning off", async () => {
  const fetchImpl = vi.fn<typeof fetch>(async () => {
    const delta = { choices: [{ delta: { content: "Summary" } }] };
    return new Response(`data: ${JSON.stringify(delta)}\n\ndata: [DONE]\n\n`);
  });
  const events = [];
  for await (const event of streamDirectModel({
    model: "auto",
    providerSettings: settings,
    system: "Summarize the page.",
    messages: [{ role: "user", content: "Summarize this article.", timestamp: 0 }],
    tools: [{ name: "read_page", description: "Read the article", parameters: { type: "object" } }],
    signal: new AbortController().signal,
    fetchImpl,
  })) {
    events.push(event);
  }
  expect(events).toContainEqual({ type: "text", text: "Summary" });
  expect(fetchImpl).toHaveBeenCalledOnce();
  expect(fetchImpl.mock.calls[0]?.[0]).toBe(endpoint);
  expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toMatchObject({
    model: "openai/gpt-6-luna",
    max_tokens: 4096,
    reasoning: { effort: "none" },
    stream: true,
    tools: [{ type: "function", function: { name: "read_page" } }],
  });
});

it("uses Luna over OpenRouter for CLI Markdown when only its key is configured", async () => {
  const fetchImpl = vi.fn<typeof fetch>(async () =>
    Response.json({ choices: [{ message: { content: "# Converted" }, finish_reason: "stop" }] }),
  );
  const ctx = {
    io: { env: {}, envForRun: {}, stderr: discardStream(), fetch: fetchImpl },
    flags: { format: "markdown", markdownMode: "llm", preprocessMode: "off", retries: 0 },
    model: {
      requestedModel: parseRequestedModelId("auto"),
      apiStatus: {
        apiKey: null,
        openrouterConfigured: true,
        openrouterApiKey: "test-router",
        providerBaseUrls: {},
      },
      summaryEngine: {
        providerRuntime: { apiKeys: { openrouter: "test-router" }, baseUrls: {} },
        envHasKeyFor: (name: string) => name === "OPENROUTER_API_KEY",
      },
      llmCalls: [],
    },
  } as unknown as UrlFlowContext;
  const { convertHtmlToMarkdown } = createMarkdownConverters(ctx, { isYoutubeUrl: false });
  expect(
    await convertHtmlToMarkdown!({
      url: "https://example.com",
      html: "<h1>Hello</h1>",
      title: null,
      siteName: null,
      timeoutMs: 1000,
    }),
  ).toEqual({ markdown: "# Converted", provider: "llm" });
  expect(fetchImpl).toHaveBeenCalledOnce();
  expect(fetchImpl.mock.calls[0]?.[0]).toBe(endpoint);
  const request = JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body));
  expect(request).toMatchObject({ model: "openai/gpt-6-luna" });
  expect(request).not.toHaveProperty("temperature");
});
