import { describe, expect, it } from "vitest";
import { resolveDirectMaxTokens } from "../apps/chrome-extension/src/lib/direct-prompts.js";
import {
  completeDirectText,
  resolveDirectModel,
} from "../apps/chrome-extension/src/lib/direct-provider.js";
import { defaultSettings } from "../apps/chrome-extension/src/lib/settings.js";
import { resolveModelSelection } from "../src/application/model-selection.js";
import { applyProviderRuntimeToModelAttempt } from "../src/engine/provider-attempt.js";
import { parseModelForRequest } from "../src/llm/model-id.js";
import { completeAnthropicDocument } from "../src/llm/providers/anthropic.js";
import { resolveRuleCandidates } from "../src/model-auto-rules.js";
import { parseRequestedModelId } from "../src/model-spec.js";

const providerSettings = {
  provider: "anthropic" as const,
  apiKeys: { anthropic: "test-key" },
  baseUrls: {},
};

describe("Anthropic defaults", () => {
  it("passes deployment IDs through to custom Direct Anthropic gateways", () => {
    const settings = {
      ...providerSettings,
      baseUrls: { anthropic: "https://gateway.example/anthropic" },
    };
    expect(resolveDirectModel("sonnet", settings).model).toBe("sonnet");
    expect(resolveDirectModel("auto", settings).model).toBe("claude-sonnet-5-6");
  });
  it("never switches Direct providers for a bare alias on a custom endpoint", () => {
    const settings = {
      provider: "openai" as const,
      apiKeys: { openai: "test", anthropic: "test" },
      baseUrls: { openai: "https://gateway.example/v1" },
    };
    expect(resolveDirectModel("sonnet", settings)).toMatchObject({
      provider: "openai",
      model: "sonnet",
      baseUrl: "https://gateway.example/v1",
    });
    expect(resolveDirectModel("anthropic/sonnet", settings)).toMatchObject({
      provider: "anthropic",
      model: "claude-sonnet-5-6",
    });
  });
  it("keeps user presets and Claude CLI pins ahead of built-in selections", () => {
    const config = {
      models: { sonnet: { id: "anthropic/claude-sonnet-5-5" } },
      cli: { claude: { model: "claude-opus-5-5" } },
    };
    const select = (explicitModelArg: string) =>
      resolveModelSelection({
        config,
        configForCli: config,
        configPath: null,
        envForRun: {},
        explicitModelArg,
      }).requestedModel;
    expect(select("sonnet")).toMatchObject({ llmModelId: "anthropic/claude-sonnet-5-5" });
    expect(select("cli/claude")).toMatchObject({ cliModel: "claude-opus-5-5" });
    expect(select("cli/claude/claude-sonnet-5-5")).toMatchObject({ cliModel: "claude-sonnet-5-5" });
    expect(parseRequestedModelId("cli/claude")).toMatchObject({ cliModel: "sonnet" });
  });
  it.each([
    ["claude", "claude-sonnet-5-6"],
    ["sonnet", "claude-sonnet-5-6"],
    ["opus", "claude-opus-5-6"],
    ["anthropic/claude-sonnet-5-5", "claude-sonnet-5-5"],
    ["anthropic/claude-opus-5-5", "claude-opus-5-5"],
  ])("agrees on %s across CLI and Direct mode", (name, id) => {
    expect(parseRequestedModelId(name)).toMatchObject({
      llmModelId: `anthropic/${id}`,
      requiredEnv: "ANTHROPIC_API_KEY",
    });
    expect(resolveDirectModel(name, providerSettings)).toMatchObject({
      provider: "anthropic",
      model: id,
    });
  });

  it("resolves prefixed aliases only after selecting the endpoint", () => {
    const request = parseRequestedModelId("anthropic/opus");
    expect(request).toMatchObject({ llmModelId: "anthropic/opus" });
    if (request.kind !== "fixed" || request.transport !== "native")
      throw new Error("Expected native model");
    const runtime = { baseUrls: {}, apiKeys: {}, openaiUseChatCompletions: undefined };
    expect(applyProviderRuntimeToModelAttempt(request, runtime).llmModelId).toBe(
      "anthropic/claude-opus-5-6",
    );
    expect(
      applyProviderRuntimeToModelAttempt(request, {
        ...runtime,
        baseUrls: { anthropic: "https://gateway.example" },
      }).llmModelId,
    ).toBe("anthropic/opus");
    expect(parseModelForRequest("anthropic/opus").model).toBe("claude-opus-5-6");
    expect(parseModelForRequest("anthropic/opus", "https://gateway.example").model).toBe("opus");
    expect(resolveDirectModel("anthropic/opus", providerSettings).model).toBe("claude-opus-5-6");
  });

  it("adds room for adaptive thinking only to implicit Direct limits", () => {
    const settings = {
      ...defaultSettings,
      provider: "anthropic" as const,
      providerApiKeys: { anthropic: "test" },
      model: "auto",
      length: "short",
    };
    expect(resolveDirectMaxTokens(settings)).toBe(768 + 16_384);
    expect(resolveDirectMaxTokens({ ...settings, model: "anthropic/claude-sonnet-5-5" })).toBe(768);
    for (const slug of ["claude-sonnet-5.5", "claude-haiku-5.5"]) {
      const router = {
        ...settings,
        model: `openrouter/anthropic/${slug}`,
        providerApiKeys: { openrouter: "test" },
      };
      expect(resolveDirectMaxTokens(router)).toBe(768 + 16_384);
      expect(resolveDirectMaxTokens({ ...router, maxOutputTokens: "512" })).toBe(512);
    }
    expect(resolveDirectMaxTokens({ ...settings, maxOutputTokens: "512" })).toBe(512);
  });

  it.each([undefined, 768])(
    "uses adaptive thinking and forwards effort for 5.6 documents (limit %s)",
    async (maxOutputTokens) => {
      const request = {
        modelId: "claude-sonnet-5-6",
        maxOutputTokens,
        apiKey: "test",
        promptText: "Summarize",
        document: {
          kind: "document",
          mediaType: "application/pdf",
          bytes: new Uint8Array([1]),
          filename: null,
        },
        timeoutMs: 2000,
        fetchImpl: async (_input: RequestInfo | URL, init?: RequestInit) => {
          expect(JSON.parse(String(init?.body))).toMatchObject({
            max_tokens: maxOutputTokens ?? 20_480,
            thinking: { type: "adaptive" },
            output_config: { effort: "max" },
          });
          return Response.json({
            content: [{ type: "thinking" }, { type: "text", text: "Summary" }],
          });
        },
      } as const;
      await expect(
        completeAnthropicDocument({ ...request, reasoningEffort: "max" }),
      ).resolves.toMatchObject({ text: "Summary" });
      await expect(
        completeAnthropicDocument({ ...request, reasoningEffort: "none" }),
      ).rejects.toThrow("requires adaptive thinking");
    },
  );
  it("preserves no up-front thinking for document summaries", async () => {
    let body: Record<string, unknown> = {};
    const result = await completeAnthropicDocument({
      modelId: "claude-sonnet-5-5",
      apiKey: "test-key",
      promptText: "Summarize this.",
      document: {
        kind: "document",
        mediaType: "application/pdf",
        bytes: new Uint8Array([1]),
        filename: null,
      },
      timeoutMs: 2000,
      fetchImpl: async (_input, init) => {
        body = JSON.parse(String(init?.body));
        return new Response(JSON.stringify({ content: [{ type: "text", text: "Summary" }] }));
      },
    });
    expect(result.text).toBe("Summary");
    expect(body.thinking).toEqual({ type: "between_tools" });
  });
  it.each(["", "auto", "gpt-fast"])("uses an active model for %j", (model) => {
    expect(resolveDirectModel(model, providerSettings).model).toBe("claude-sonnet-5-6");
  });

  it.each([1_000, 100_000, 300_000])(
    "uses an active CLI fallback for %i tokens",
    (promptTokens) => {
      const candidates = resolveRuleCandidates({ kind: "text", promptTokens, config: null });
      expect(candidates).toContain("anthropic/claude-sonnet-5-6");
      expect(candidates).not.toContain("anthropic/claude-sonnet-5-5");
      expect(candidates).not.toContain("anthropic/claude-sonnet-4-5");
    },
  );

  it.each([
    ["auto", { type: "adaptive" }],
    ["anthropic/claude-sonnet-5-5", { type: "between_tools" }],
    ["anthropic/claude-sonnet-4-6", undefined],
  ] as const)("uses model-specific thinking for %s", async (model, thinking) => {
    let body: Record<string, unknown> = {};
    const result = await completeDirectText({
      model,
      providerSettings,
      system: "Reply briefly.",
      prompt: "Say hello.",
      signal: new AbortController().signal,
      fetchImpl: async (_input, init) => {
        body = JSON.parse(String(init?.body));
        return new Response(
          'event: content_block_delta\ndata: {"index":0,"delta":{"type":"text_delta","text":"hello"}}\n\nevent: message_stop\ndata: {}\n\n',
          {
            headers: { "content-type": "text/event-stream" },
          },
        );
      },
    });
    expect(result.text).toBe("hello");
    expect(body.thinking).toEqual(thinking);
  });
});
