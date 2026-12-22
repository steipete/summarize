import { describe, expect, it } from "vitest";
import {
  completeDirectText,
  resolveDirectModel,
} from "../apps/chrome-extension/src/lib/direct-provider.js";
import { completeAnthropicDocument } from "../src/llm/providers/anthropic.js";
import { resolveRuleCandidates } from "../src/model-auto-rules.js";

const providerSettings = {
  provider: "anthropic" as const,
  apiKeys: { anthropic: "test-key" },
  baseUrls: {},
};

describe("Anthropic defaults", () => {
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
    expect(resolveDirectModel(model, providerSettings).model).toBe("claude-sonnet-5-5");
  });

  it.each([1_000, 100_000, 300_000])(
    "uses an active CLI fallback for %i tokens",
    (promptTokens) => {
      const candidates = resolveRuleCandidates({ kind: "text", promptTokens, config: null });
      expect(candidates).toContain("anthropic/claude-sonnet-5-5");
      expect(candidates).not.toContain("anthropic/claude-sonnet-4-5");
    },
  );

  it.each(["auto", "anthropic/claude-sonnet-4-6"])(
    "preserves no up-front thinking for %s",
    async (model) => {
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
      expect(body.thinking).toEqual(model === "auto" ? { type: "between_tools" } : undefined);
    },
  );
});
