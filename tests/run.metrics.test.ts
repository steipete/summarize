import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createRunMetrics } from "../src/application/metrics.js";
import { buildRunMetricsReport, sumTokenUsage } from "../src/costs.js";
import { normalizeAnthropicUsage, normalizeOpenAiUsage } from "../src/llm/usage.js";

describe("run metrics cost estimation", () => {
  it("uses the reported price for variable-rate OpenRouter Claude calls", async () => {
    const id = "anthropic/claude-fable-5.2:nitro";
    const metrics = createRunMetrics({ env: {}, fetchImpl: vi.fn(), maxOutputTokensArg: null });
    const tokens = { prompt_tokens: 100, completion_tokens: 5 };
    const call = { provider: "openai", model: `openai/${id}`, purpose: "summary" } as const;
    metrics.llmCalls.push({ ...call, usage: normalizeOpenAiUsage(tokens, id) });
    await expect(metrics.estimateCostUsd()).resolves.toBeNull();
    metrics.llmCalls[0].usage = normalizeOpenAiUsage({ ...tokens, cost: 0.002 }, id);
    await expect(metrics.estimateCostUsd()).resolves.toBe(0.002);
    const byok = { ...tokens, cost: 0, is_byok: true };
    metrics.llmCalls[0].usage = normalizeOpenAiUsage(byok, id);
    await expect(metrics.estimateCostUsd()).resolves.toBeNull();
    metrics.llmCalls[0].usage = normalizeOpenAiUsage(
      { ...byok, cost: 0.0001, cost_details: { upstream_inference_cost: 0.002 } },
      id,
    );
    await expect(metrics.estimateCostUsd()).resolves.toBeCloseTo(0.0021, 12);
  });
  it("counts gateway cache tokens once for Claude", async () => {
    const metrics = createRunMetrics({ env: {}, fetchImpl: vi.fn(), maxOutputTokensArg: null });
    const id = "anthropic/claude-sonnet-5.6:exacto";
    const usage = normalizeOpenAiUsage(
      {
        prompt_tokens: 100,
        completion_tokens: 5,
        prompt_tokens_details: { cached_tokens: 70, cache_write_tokens: 10 },
      },
      id,
    );
    expect(usage?.promptTokens).toBe(100);
    metrics.llmCalls.push({ provider: "openai", model: `openai/${id}`, purpose: "summary", usage });
    await expect(metrics.estimateCostUsd()).resolves.toBeCloseTo(
      (20 * 2 + 70 * 0.1 + 10 * 2.5 + 5 * 10) / 1e6,
      12,
    );
  });
  it.each([
    ["claude-opus-5-6", 4, 20, 0.2],
    ["claude-opus-5-5", 4, 20, 0.2],
    ["claude-sonnet-5-6", 2, 10, 0.1],
    ["claude-sonnet-5-5", 2, 10, 0.1],
    ["claude-fable-5-2", 8, 40, 0.2],
    ["claude-haiku-5-5", 0.5, 2.5, 0.05],
  ] as const)(
    "prices cache reads and both write durations for %s",
    async (id, input, output, read) => {
      const metrics = createRunMetrics({ env: {}, fetchImpl: vi.fn(), maxOutputTokensArg: null });
      const usage = normalizeAnthropicUsage({
        input: 1,
        cacheRead: 99_990,
        cacheWrite: 10,
        cacheWrite1h: 4,
        output: 2,
      });
      expect(usage?.promptTokens).toBe(100_001);
      expect(usage).toEqual(
        normalizeAnthropicUsage({
          input_tokens: 1,
          cache_read_input_tokens: 99_990,
          cache_creation_input_tokens: 10,
          cache_creation: { ephemeral_1h_input_tokens: 4 },
          output_tokens: 2,
        }),
      );
      metrics.llmCalls.push({
        provider: "anthropic",
        model: `anthropic/${id}`,
        purpose: "summary",
        usage,
      });
      await expect(metrics.estimateCostUsd()).resolves.toBeCloseTo(
        (input * (1 + 6 * 1.25 + 4 * 2) + read * 99_990 + output * 2) / 1e6,
        12,
      );
    },
  );
  it("keeps zero, ignores nonfinite counts, and preserves model order and partial usage", () => {
    const summary = { provider: "openai", model: "first", purpose: "summary" } as const;
    const second = { ...summary, model: "second" };
    const { llm } = buildRunMetricsReport({
      firecrawlRequests: 0,
      apifyRequests: 0,
      llmCalls: [
        { ...summary, usage: null },
        {
          ...second,
          usage: { promptTokens: 0, completionTokens: Number.NaN, totalTokens: Infinity },
        },
        { ...summary, usage: { promptTokens: 1, completionTokens: null, totalTokens: null } },
        { ...summary, usage: { promptTokens: 2, completionTokens: 4, totalTokens: null } },
      ],
    });
    expect(llm).toEqual([
      {
        provider: "openai",
        model: "first",
        calls: 3,
        promptTokens: 3,
        completionTokens: 4,
        totalTokens: null,
      },
      {
        provider: "openai",
        model: "second",
        calls: 1,
        promptTokens: 0,
        completionTokens: null,
        totalTokens: null,
      },
    ]);
    expect(sumTokenUsage(llm)).toEqual({ promptTokens: 3, completionTokens: 4, totalTokens: null });
  });

  it("distinguishes no charges, zero transcription, and unpriced partial usage", async () => {
    const metrics = createRunMetrics({ env: {}, fetchImpl: vi.fn(), maxOutputTokensArg: null });
    await expect(metrics.estimateCostUsd()).resolves.toBeNull();
    metrics.setTranscriptionCost(0);
    await expect(metrics.estimateCostUsd()).resolves.toBe(0);
    metrics.setTranscriptionCost(Number.NaN);
    await expect(metrics.estimateCostUsd()).resolves.toBeNull();
    metrics.setTranscriptionCost(1);
    metrics.llmCalls.push({
      provider: "openai",
      model: "unknown",
      purpose: "summary",
      usage: { promptTokens: 3, completionTokens: null, totalTokens: 7 },
    });
    await expect(metrics.estimateCostUsd()).resolves.toBeNull();
  });
  it("estimates GPT-6 costs and limits without a pricing cache or network call", async () => {
    const fetchImpl = vi.fn();
    const metrics = createRunMetrics({ env: {}, fetchImpl, maxOutputTokensArg: 200_000 });
    metrics.llmCalls.push({
      provider: "openai",
      model: "openai/gpt-6-sol",
      usage: { promptTokens: 1000, completionTokens: 100, totalTokens: 1100 },
      purpose: "summary",
    });
    await expect(metrics.estimateCostUsd()).resolves.toBeCloseTo(0.003);
    await expect(metrics.resolveMaxInputTokensForCall("openai/gpt-6-sol")).resolves.toBe(922_000);
    await expect(metrics.resolveMaxOutputTokensForCall("openai/gpt-6-sol")).resolves.toBe(128_000);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("keeps the total unknown when any billable call lacks usage and an explicit cost", async () => {
    const home = mkdtempSync(join(tmpdir(), "summarize-run-metrics-"));
    try {
      const metrics = createRunMetrics({
        env: { HOME: home },
        fetchImpl: vi.fn<typeof fetch>(),
        maxOutputTokensArg: null,
      });
      metrics.llmCalls.push(
        {
          provider: "cli",
          model: "cli/codex",
          usage: null,
          costUsd: 0.25,
          purpose: "summary",
        },
        {
          provider: "openai",
          model: "openai/gpt-5.5",
          usage: null,
          purpose: "speaker-identification",
        },
      );

      await expect(metrics.estimateCostUsd()).resolves.toBeNull();
      metrics.llmCalls.pop();
      await expect(metrics.estimateCostUsd()).resolves.toBe(0.25);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("keeps Ollama calls unknown without an explicit verified cost", async () => {
    const home = mkdtempSync(join(tmpdir(), "summarize-run-metrics-"));
    try {
      const metrics = createRunMetrics({
        env: { HOME: home },
        fetchImpl: vi.fn<typeof fetch>(),
        maxOutputTokensArg: null,
      });
      metrics.llmCalls.push({
        provider: "ollama",
        model: "ollama/llama3.2",
        usage: null,
        purpose: "summary",
      });
      metrics.setTranscriptionCost(0.4);

      await expect(metrics.estimateCostUsd()).resolves.toBeNull();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("uses an explicit verified zero cost for free-model calls", async () => {
    const home = mkdtempSync(join(tmpdir(), "summarize-run-metrics-"));
    try {
      const metrics = createRunMetrics({
        env: { HOME: home },
        fetchImpl: vi.fn<typeof fetch>(),
        maxOutputTokensArg: null,
      });
      metrics.llmCalls.push({
        provider: "openai",
        model: "openai/xiaomi/mimo-v2-flash:free",
        usage: null,
        costUsd: 0,
        purpose: "summary",
      });
      metrics.setTranscriptionCost(0.4);

      await expect(metrics.estimateCostUsd()).resolves.toBe(0.4);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("keeps the total unknown when a free call accompanies an unpriced paid call", async () => {
    const home = mkdtempSync(join(tmpdir(), "summarize-run-metrics-"));
    const addCalls = (metrics: ReturnType<typeof createRunMetrics>) => {
      metrics.llmCalls.push(
        {
          provider: "ollama",
          model: "ollama/llama3.2",
          usage: null,
          costUsd: 0,
          purpose: "summary",
        },
        {
          provider: "openai",
          model: "openai/model-not-in-catalog",
          usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120 },
          purpose: "speaker-identification",
        },
      );
      metrics.setTranscriptionCost(0.4);
    };
    try {
      const withoutCatalog = createRunMetrics({
        env: { HOME: home },
        fetchImpl: vi.fn<typeof fetch>(),
        maxOutputTokensArg: null,
      });
      addCalls(withoutCatalog);
      await expect(withoutCatalog.estimateCostUsd()).resolves.toBeNull();

      const cacheDir = join(home, ".summarize", "cache");
      mkdirSync(cacheDir, { recursive: true });
      writeFileSync(join(cacheDir, "litellm-model_prices_and_context_window.json"), "{}");
      const missingFromCatalog = createRunMetrics({
        env: { HOME: home },
        fetchImpl: vi.fn<typeof fetch>(),
        maxOutputTokensArg: null,
      });
      addCalls(missingFromCatalog);
      await expect(missingFromCatalog.estimateCostUsd()).resolves.toBeNull();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
