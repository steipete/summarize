import {
  ANTHROPIC_CURRENT_MODELS,
  normalizeAnthropicPayload,
} from "@steipete/summarize-core/runtime";
import { describe, expect, it, vi } from "vitest";
import {
  completeDirectText,
  resolveDirectModel,
  streamDirectModel,
} from "../apps/chrome-extension/src/lib/direct-provider.js";
import { GPT_FAST_MODEL_ID } from "../src/application/model-catalog.js";
import { buildModelPickerOptions } from "../src/daemon/models.js";
import { getCurrentAnthropicModel } from "../src/llm/anthropic-catalog.js";
import {
  completeAnthropicText,
  prepareAnthropicReasoning,
} from "../src/llm/providers/anthropic.js";
import { resolveRuleCandidates } from "../src/model-auto-rules.js";
import { parseRequestedModelId } from "../src/model-spec.js";
import {
  resolveLiteLlmMaxInputTokensForModelId,
  resolveLiteLlmMaxOutputTokensForModelId,
  resolveLiteLlmPricingForModelId,
} from "../src/pricing/litellm.js";

describe("current public models", () => {
  it("uses Luna for budget summaries and Sol for the fast preset", () => {
    expect(GPT_FAST_MODEL_ID).toBe("openai/gpt-6.2-sol");
    for (const kind of ["text", "website", "file", "youtube", "image"] as const) {
      expect(resolveRuleCandidates({ kind, promptTokens: 1000, config: null })).toContain(
        "openai/gpt-6-luna",
      );
    }
    expect(
      resolveDirectModel("auto", { provider: "openai", apiKeys: { openai: "test" }, baseUrls: {} })
        .model,
    ).toBe("gpt-6-luna");
    expect(parseRequestedModelId("openai/gpt-6.2-sol-fast")).toMatchObject({
      llmModelId: "openai/gpt-6.2-sol",
      requestOptions: { serviceTier: "fast" },
    });
    expect(parseRequestedModelId("openai/gpt-5-mini")).toMatchObject({
      llmModelId: "openai/gpt-5-mini",
    });
  });

  it.each(ANTHROPIC_CURRENT_MODELS)("resolves $id without a downloaded catalog", (entry) => {
    const model = getCurrentAnthropicModel(entry.id)!;
    expect(model.thinkingLevelMap).toMatchObject({ xhigh: "xhigh", max: "max" });
    expect(model).toMatchObject({
      id: entry.id,
      reasoning: true,
      contextWindow: 1_000_000,
      maxTokens: 128_000,
      compat: { forceAdaptiveThinking: true },
    });
    expect(resolveLiteLlmMaxInputTokensForModelId({}, `anthropic/${entry.id}`)).toBe(1_000_000);
    expect(resolveLiteLlmMaxOutputTokensForModelId({}, `anthropic/${entry.id}`)).toBe(128_000);
    expect(resolveLiteLlmPricingForModelId({}, `anthropic/${entry.id}`)).toMatchObject({
      inputUsdPerToken: entry.input / 1e6,
      outputUsdPerToken: entry.output / 1e6,
    });
    for (const effort of ["low", "medium", "high", "xhigh", "max"] as const) {
      expect(
        prepareAnthropicReasoning({
          baseModel: model,
          isSyntheticCustomGateway: false,
          reasoningEffort: effort,
        }).reasoning,
      ).toBe(effort);
      expect(
        normalizeAnthropicPayload({
          model: entry.id,
          temperature: 1,
          thinking: { type: "enabled", budget_tokens: 1000 },
          output_config: { effort },
        }),
      ).toEqual({ model: entry.id, thinking: { type: "adaptive" }, output_config: { effort } });
    }
    if (entry.thinking === "adaptive")
      expect(() =>
        prepareAnthropicReasoning({
          baseModel: model,
          isSyntheticCustomGateway: false,
          reasoningEffort: "none",
        }),
      ).toThrow("requires adaptive thinking");
    else
      expect(
        prepareAnthropicReasoning({
          baseModel: model,
          isSyntheticCustomGateway: false,
          reasoningEffort: "none",
        }).reasoning,
      ).toBeUndefined();
  });

  it.each(ANTHROPIC_CURRENT_MODELS)(
    "forwards every effort through the SDK for $id",
    async (entry) => {
      let body: Record<string, unknown> = {};
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_url, init) => {
          body = JSON.parse(String(init?.body));
          const events = [
            [
              "message_start",
              {
                type: "message_start",
                message: {
                  id: "synthetic",
                  type: "message",
                  role: "assistant",
                  model: entry.id,
                  content: [],
                  stop_reason: null,
                  stop_sequence: null,
                  usage: { input_tokens: 1, output_tokens: 0 },
                },
              },
            ],
            [
              "content_block_start",
              { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
            ],
            [
              "content_block_delta",
              {
                type: "content_block_delta",
                index: 0,
                delta: { type: "text_delta", text: "Summary" },
              },
            ],
            ["content_block_stop", { type: "content_block_stop", index: 0 }],
            [
              "message_delta",
              {
                type: "message_delta",
                delta: { stop_reason: "end_turn", stop_sequence: null },
                usage: { output_tokens: 1 },
              },
            ],
            ["message_stop", { type: "message_stop" }],
          ];
          return new Response(
            events
              .map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
              .join(""),
            { headers: { "content-type": "text/event-stream" } },
          );
        }),
      );
      try {
        for (const reasoningEffort of ["low", "medium", "high", "xhigh", "max"] as const) {
          const result = await completeAnthropicText({
            modelId: entry.id,
            apiKey: "test-key",
            context: { messages: [{ role: "user", content: "Summarize", timestamp: 0 }] },
            reasoningEffort,
            signal: new AbortController().signal,
          });
          expect(result.text).toBe("Summary");
          expect(body.output_config).toMatchObject({ effort: reasoningEffort });
          expect(body.thinking).toMatchObject({ type: "adaptive" });
        }
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it.each(["claude-haiku-5-5", "claude-haiku-5-5-20261201"])(
    "prices %s's long input tier at the documented boundary",
    (id) => {
      expect(
        resolveLiteLlmPricingForModelId({}, `anthropic/${id}`, 100_000)?.inputUsdPerToken,
      ).toBe(0.1 / 1e6);
      expect(resolveLiteLlmPricingForModelId({}, `anthropic/${id}`, 100_001)).toMatchObject({
        inputUsdPerToken: 0.5 / 1e6,
        outputUsdPerToken: 2.5 / 1e6,
      });
    },
  );

  it("lists current Claude models once and removes retired picker entries", async () => {
    const env = { ANTHROPIC_API_KEY: "test" };
    const { options } = await buildModelPickerOptions({
      envForRun: env,
      configForCli: null,
      fetchImpl: vi.fn(),
    });
    for (const model of ANTHROPIC_CURRENT_MODELS)
      expect(options.filter((o) => o.id === `anthropic/${model.id}`)).toHaveLength(1);
    expect(options.some((o) => o.id.startsWith("anthropic/claude-sonnet-4-5"))).toBe(false);
  });

  it.each(ANTHROPIC_CURRENT_MODELS)("normalizes direct browser requests for $id", async (entry) => {
    let body: Record<string, unknown> = {};
    for await (const _ of streamDirectModel({
      model: `anthropic/${entry.id}`,
      providerSettings: { provider: "anthropic", apiKeys: { anthropic: "test" }, baseUrls: {} },
      system: "Summarize",
      messages: [{ role: "user", content: "Synthetic text", timestamp: 0 }],
      signal: new AbortController().signal,
      fetchImpl: async (_input, init) => {
        body = JSON.parse(String(init?.body));
        return new Response("event: message_stop\ndata: {}\n\n");
      },
    })) {
      /* consume */
    }
    expect(body.thinking).toEqual({ type: entry.thinking });
  });

  it.each(["openai/gpt-6.2-astra", "openai/gpt-6.3-astra"])(
    "resolves %s Fast without changing the pinned model",
    (model) => {
      expect(parseRequestedModelId(`${model}-fast`)).toMatchObject({
        llmModelId: model,
        requestOptions: { serviceTier: "fast" },
      });
    },
  );

  it.each(["openai/gpt-6.2-sol", "openai/gpt-6.3-astra"])(
    "preserves complete encrypted reasoning and output order in the next %s browser request",
    async (model) => {
      const output = [
        {
          type: "reasoning",
          id: "reason-1",
          summary: [],
          encrypted_content: "synthetic-reasoning",
        },
        { type: "function_call", id: "item-1", call_id: "call-1", name: "lookup", arguments: "{}" },
      ];
      const bodies: Array<Record<string, unknown>> = [];
      const settings = { provider: "openai" as const, apiKeys: { openai: "test" }, baseUrls: {} };
      const fetchImpl = vi.fn(async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return new Response(
          `data: ${JSON.stringify({ type: "response.completed", response: { output } })}\n\n`,
        );
      });
      let assistant;
      for await (const event of streamDirectModel({
        model,
        providerSettings: settings,
        system: "Help",
        messages: [],
        signal: new AbortController().signal,
        fetchImpl,
      })) {
        if (event.type === "assistant") assistant = event.assistant;
      }
      expect(assistant?.openaiResponsesOutput).toEqual(output);
      if (!assistant) throw new Error("Missing assistant");
      for await (const _ of streamDirectModel({
        model,
        providerSettings: settings,
        system: "Help",
        messages: [
          assistant,
          {
            role: "toolResult",
            toolCallId: "call-1",
            toolName: "lookup",
            content: [{ type: "text", text: "result" }],
            isError: false,
            timestamp: 1,
          },
        ],
        signal: new AbortController().signal,
        fetchImpl,
      })) {
        /* consume */
      }
      expect(bodies[1].model).toBe(model.slice("openai/".length));
      expect(bodies[1].input).toEqual([
        { role: "developer", content: "Help" },
        ...output,
        { type: "function_call_output", call_id: "call-1", output: "result" },
      ]);
    },
  );

  it("preserves partial browser summaries at the output limit without executing partial tools", async () => {
    const result = await completeDirectText({
      model: "openai/gpt-6-luna",
      providerSettings: { provider: "openai", apiKeys: { openai: "test" }, baseUrls: {} },
      system: "Summarize",
      prompt: "Synthetic text",
      signal: new AbortController().signal,
      fetchImpl: async () =>
        new Response(
          [
            { type: "response.output_text.delta", delta: "Partial summary" },
            {
              type: "response.output_item.added",
              item: {
                type: "function_call",
                id: "item",
                call_id: "call",
                name: "lookup",
                arguments: "{",
              },
            },
            {
              type: "response.incomplete",
              response: { incomplete_details: { reason: "max_output_tokens" } },
            },
          ]
            .map((event) => `data: ${JSON.stringify(event)}\n\n`)
            .join(""),
        ),
    });
    expect(result.text).toBe("Partial summary");
    expect(result.assistant.stopReason).toBe("length");
    expect(result.assistant.content).toEqual([{ type: "text", text: "Partial summary" }]);
  });

  it("rejects browser Responses failures other than the output limit", async () => {
    await expect(
      completeDirectText({
        model: "openai/gpt-6-luna",
        providerSettings: { provider: "openai", apiKeys: { openai: "test" }, baseUrls: {} },
        system: "Summarize",
        prompt: "Synthetic text",
        signal: new AbortController().signal,
        fetchImpl: async () =>
          new Response(
            `data: ${JSON.stringify({ type: "response.incomplete", response: { incomplete_details: { reason: "content_filter" } } })}\n\n`,
          ),
      }),
    ).rejects.toThrow("response.incomplete");
  });

  it("streams browser Responses tool calls and preserves their next-turn output", async () => {
    let body: Record<string, unknown> = {};
    const fetchImpl = vi.fn(async (url, init) => {
      expect(String(url)).toBe("https://api.openai.com/v1/responses");
      body = JSON.parse(String(init?.body));
      return new Response(
        [
          { type: "response.output_text.delta", delta: "Summary" },
          {
            type: "response.output_item.added",
            item: {
              type: "function_call",
              id: "item-1",
              call_id: "call-1",
              name: "lookup",
              arguments: "",
            },
          },
          {
            type: "response.function_call_arguments.delta",
            item_id: "item-1",
            delta: '{"q":"test"}',
          },
          { type: "response.completed" },
        ]
          .map((event) => `data: ${JSON.stringify(event)}\n\n`)
          .join(""),
      );
    });
    const options = {
      model: "openai/gpt-6-luna",
      providerSettings: { provider: "openai" as const, apiKeys: { openai: "test" }, baseUrls: {} },
      system: "Summarize",
      signal: new AbortController().signal,
      fetchImpl,
    };
    const events = [];
    for await (const event of streamDirectModel({
      ...options,
      messages: [{ role: "user", content: "Text", timestamp: 0 }],
    }))
      events.push(event);
    const final = events.find((e) => e.type === "assistant");
    expect(final?.type).toBe("assistant");
    if (final?.type !== "assistant") throw new Error("Missing assistant");
    expect(final.assistant.content).toContainEqual({
      type: "toolCall",
      id: "call-1",
      name: "lookup",
      arguments: { q: "test" },
    });
    for await (const _ of streamDirectModel({
      ...options,
      messages: [
        final.assistant,
        {
          role: "toolResult",
          toolCallId: "call-1",
          toolName: "lookup",
          content: [{ type: "text", text: "result" }],
          isError: false,
          timestamp: 1,
        },
      ],
    })) {
      /* consume */
    }
    expect(body.input).toContainEqual({
      type: "function_call_output",
      call_id: "call-1",
      output: "result",
    });
    expect(body.store).toBe(false);
    expect(body.include).toEqual(["reasoning.encrypted_content"]);
  });
});
