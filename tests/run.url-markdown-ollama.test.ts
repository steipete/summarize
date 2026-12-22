import { describe, expect, it, vi } from "vitest";
import { parseRequestedModelId } from "../src/model-spec.js";
import { discardStream as sink } from "./helpers/streams.js";

const mocks = vi.hoisted(() => ({
  markitdown: vi.fn(async () => ({ markdown: "# Local" })),
  createLlmMarkdownConverters: vi.fn(() => ({
    html: async () => "# Converted",
    transcript: async () => "# Converted",
  })),
}));

vi.mock("../src/llm/markdown-converters.js", () => ({
  createLlmMarkdownConverters: mocks.createLlmMarkdownConverters,
}));

vi.mock("../src/markitdown.js", () => ({ convertToMarkdownWithMarkitdown: mocks.markitdown }));
vi.mock("../src/run/env.js", () => ({ hasUvxCli: () => true }));

import { createMarkdownConverters } from "../src/run/flows/url/markdown.js";
import type { UrlFlowContext } from "../src/run/flows/url/types.js";

describe("URL markdown Ollama routing", () => {
  function createContext() {
    const fixedModel = parseRequestedModelId("ollama/qwen3:0.6b");
    if (fixedModel.kind !== "fixed" || fixedModel.transport !== "native") {
      throw new Error("expected fixed native Ollama model");
    }

    return {
      io: {
        env: {},
        envForRun: {},
        stdout: sink(),
        stderr: sink(),
        fetch: globalThis.fetch.bind(globalThis),
        execFileImpl: vi.fn(),
      },
      flags: {
        format: "markdown",
        markdownMode: "llm",
        transcriptTimestamps: false,
        preprocessMode: "off",
        retries: 0,
        verbose: false,
        verboseColor: false,
      },
      model: {
        requestedModel: fixedModel,
        fixedModelSpec: fixedModel,
        apiStatus: {
          xaiApiKey: null,
          googleApiKey: null,
          apiKey: "sk-openai",
          anthropicApiKey: null,
          openrouterApiKey: null,
          openrouterConfigured: false,
          googleConfigured: false,
          anthropicConfigured: false,
          zaiApiKey: null,
          zaiBaseUrl: "",
          nvidiaApiKey: null,
          nvidiaBaseUrl: "",
          ollamaBaseUrl: "http://ollama-box:11434/v1",
          providerBaseUrls: {
            openai: null,
            anthropic: null,
            google: null,
            xai: null,
          },
        },
        openaiUseChatCompletions: false,
        openaiRequestOptions: undefined,
        openaiRequestOptionsOverride: undefined,
        llmCalls: [],
        summaryEngine: {
          providerRuntime: {
            apiKeys: { ollama: null },
            baseUrls: { ollama: "http://ollama-box:11434/v1" },
          },
          envHasKeyFor: () => true,
        },
      },
    } as unknown as UrlFlowContext;
  }
  it("allows llm markdown with fixed Ollama models and forwards the Ollama base URL", () => {
    const converters = createMarkdownConverters(createContext(), { isYoutubeUrl: false });

    expect(converters.markdownProvider).toBe("ollama");
    expect(converters.convertHtmlToMarkdown).not.toBeNull();
    expect(mocks.createLlmMarkdownConverters).toHaveBeenCalledWith(
      expect.objectContaining({
        modelId: "ollama/qwen3:0.6b",
        openaiApiKey: null,
        openaiBaseUrlOverride: "http://ollama-box:11434/v1",
        ollamaBaseUrlOverride: "http://ollama-box:11434/v1",
        forceChatCompletions: true,
      }),
    );
  });
  it.each([
    ["llm", false, true, false],
    ["llm", true, true, false],
    ["auto", false, true, true],
    ["auto", true, false, true],
  ] as const)(
    "routes %s with extract=%s after a model failure",
    async (markdownMode, extractMode, useModel, useLocal) => {
      const ctx = createContext();
      Object.assign(ctx.flags, { markdownMode, extractMode, preprocessMode: "auto" });
      mocks.markitdown.mockClear();
      const html = vi.fn().mockRejectedValue(new Error("conversion failed"));
      mocks.createLlmMarkdownConverters.mockReturnValueOnce({ html, transcript: vi.fn() });
      const { convertHtmlToMarkdown } = createMarkdownConverters(ctx, { isYoutubeUrl: false });
      if (!convertHtmlToMarkdown) throw new Error("missing converter");
      const result = convertHtmlToMarkdown({
        url: "https://example.org",
        html: "<p>Body</p>",
        title: null,
        siteName: null,
        timeoutMs: 1000,
      });
      if (useLocal)
        await expect(result).resolves.toEqual({ markdown: "# Local", provider: "markitdown" });
      else await expect(result).rejects.toThrow("conversion failed");
      expect(html).toHaveBeenCalledTimes(Number(useModel));
      expect(mocks.markitdown).toHaveBeenCalledTimes(Number(useLocal));
    },
  );
});
