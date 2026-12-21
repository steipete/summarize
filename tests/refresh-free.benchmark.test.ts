import { describe, expect, it, vi } from "vitest";
import {
  benchmarkOpenRouterModels,
  classifyBenchmarkFailure,
  refineBenchmarkCandidates,
  selectBenchmarkCandidates,
  type BenchmarkedOpenRouterModel,
} from "../src/refresh-free/benchmark.js";
import type { OpenRouterModelEntry } from "../src/refresh-free/catalog.js";

function catalogModel(id: string): OpenRouterModelEntry {
  return {
    id,
    contextLength: 8192,
    maxCompletionTokens: 1024,
    supportedParametersCount: 2,
    modality: "text",
    inferredParamB: 70,
    createdAtMs: 1,
  };
}

function benchmarkModel(
  id: string,
  overrides: Partial<BenchmarkedOpenRouterModel> = {},
): BenchmarkedOpenRouterModel {
  return {
    openrouterModelId: id,
    initialLatencyMs: 100,
    medianLatencyMs: 100,
    totalLatencyMs: 100,
    successCount: 1,
    contextLength: 8192,
    maxCompletionTokens: 1024,
    supportedParametersCount: 2,
    modality: "text",
    inferredParamB: 70,
    ...overrides,
  };
}

describe("refresh-free benchmark", () => {
  it("classifies provider failures", () => {
    expect(classifyBenchmarkFailure("empty summary")).toBe("empty");
    expect(classifyBenchmarkFailure("Rate limit exceeded: per-day")).toBe("rateLimitDay");
    expect(classifyBenchmarkFailure("Rate limit exceeded")).toBe("rateLimitMin");
    expect(classifyBenchmarkFailure("No allowed providers are available")).toBe("noProviders");
    expect(classifyBenchmarkFailure("request timed out")).toBe("timeout");
    expect(classifyBenchmarkFailure("provider returned error")).toBe("providerError");
    expect(classifyBenchmarkFailure("unknown")).toBe("other");
  });

  it("benchmarks concurrently while preserving result metadata", async () => {
    let nowMs = 0;
    const generate = vi.fn(async () => {
      nowMs += 10;
      return { text: "OK" };
    });
    const progress = vi.fn();
    const success = vi.fn();

    const result = await benchmarkOpenRouterModels({
      models: [catalogModel("a:free"), catalogModel("b:free")],
      openrouterKey: "key",
      concurrency: 2,
      timeoutMs: 100,
      fetchImpl: fetch,
      generate,
      now: () => nowMs,
      onProgress: progress,
      onSuccess: success,
    });

    expect(result.working).toHaveLength(2);
    expect(result.testedCount).toBe(2);
    expect(result.failureCounts).toEqual({
      empty: 0,
      rateLimitMin: 0,
      rateLimitDay: 0,
      noProviders: 0,
      timeout: 0,
      providerError: 0,
      other: 0,
    });
    expect(progress).toHaveBeenCalledTimes(2);
    expect(success).toHaveBeenCalledTimes(2);
  });

  it("applies a global cooldown and retries per-minute limits once", async () => {
    let nowMs = 10_000;
    const generate = vi
      .fn()
      .mockRejectedValueOnce(new Error("Rate limit exceeded"))
      .mockResolvedValueOnce({ text: "OK" });
    const cooldown = vi.fn();

    const result = await benchmarkOpenRouterModels({
      models: [catalogModel("a:free")],
      openrouterKey: "key",
      concurrency: 1,
      timeoutMs: 100,
      fetchImpl: fetch,
      cooldownMs: 65_000,
      generate,
      now: () => nowMs,
      sleep: async (ms) => {
        nowMs += ms;
      },
      onCooldown: cooldown,
    });

    expect(generate).toHaveBeenCalledTimes(2);
    expect(cooldown).toHaveBeenCalledWith(65_000);
    expect(result.working).toHaveLength(1);
    expect(result.failureCounts.rateLimitMin).toBe(1);
  });

  it("reports the original limit once when the retry also fails", async () => {
    const generate = vi
      .fn()
      .mockRejectedValueOnce(new Error("Rate limit exceeded: free-models-per-min"))
      .mockRejectedValueOnce(new Error("provider error"));
    const onFailure = vi.fn();
    const onProgress = vi.fn();
    const result = await benchmarkOpenRouterModels({
      models: [catalogModel("a:free")],
      openrouterKey: "test",
      concurrency: 1,
      timeoutMs: 100,
      fetchImpl: fetch,
      generate,
      now: () => 10_000,
      sleep: async () => {},
      onFailure,
      onProgress,
    });
    expect(result.working).toEqual([]);
    expect(result.failureCounts).toMatchObject({ rateLimitMin: 1, providerError: 0 });
    expect(onFailure).toHaveBeenCalledExactlyOnceWith({
      modelId: "a:free",
      kind: "rateLimitMin",
      message: "Rate limit exceeded: free-models-per-min",
    });
    expect(onProgress).toHaveBeenCalledExactlyOnceWith({
      done: 1,
      total: 1,
      okCount: 0,
      elapsedMs: 0,
    });
  });

  it("uses the OpenRouter rate-limit diagnostic for an HTTP cooldown and retry", async () => {
    let nowMs = 10_000;
    let requestCount = 0;
    const sleep = vi.fn(async (ms: number) => {
      nowMs += ms;
    });
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      requestCount += 1;
      if (requestCount === 1) {
        return new Response(
          JSON.stringify({ error: { message: "Rate limit exceeded: free-models-per-min" } }),
          { status: 429, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "OK" } }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const result = await benchmarkOpenRouterModels({
      models: [catalogModel("meta-llama/llama-3.3-70b-instruct:free")],
      openrouterKey: "key",
      concurrency: 1,
      timeoutMs: 100,
      fetchImpl,
      cooldownMs: 65_000,
      now: () => nowMs,
      sleep,
    });

    expect(requestCount).toBe(2);
    expect(sleep).toHaveBeenCalledWith(65_000);
    expect(result.working).toHaveLength(1);
    expect(result.failureCounts.rateLimitMin).toBe(1);
  });

  it("selects smart candidates first, then fills by reliability and speed", () => {
    const selected = selectBenchmarkCandidates(
      [
        benchmarkModel("fast", { medianLatencyMs: 1, contextLength: 100 }),
        benchmarkModel("smart", { medianLatencyMs: 20, contextLength: 1000 }),
        benchmarkModel("reliable", { medianLatencyMs: 10, successCount: 3, contextLength: 10 }),
      ],
      { smart: 1, maxCandidates: 3 },
    );

    expect(selected).toEqual(["smart", "reliable", "fast"]);
  });

  it("counts unique IDs across both selection passes and breaks ties by id", () => {
    const input = [
      benchmarkModel("z"),
      benchmarkModel("b"),
      benchmarkModel("b"),
      benchmarkModel("a"),
    ];
    expect(selectBenchmarkCandidates(input, { smart: 2, maxCandidates: 3 })).toEqual([
      "a",
      "b",
      "z",
    ]);
    expect(selectBenchmarkCandidates(input, { smart: 3, maxCandidates: 1 })).toEqual(["a"]);
    expect(input.map((model) => model.openrouterModelId)).toEqual(["z", "b", "b", "a"]);
  });

  it("refines latency and success counts for selected candidates", async () => {
    let nowMs = 0;
    const generate = vi.fn(async () => {
      nowMs += 20;
      return { text: "OK" };
    });
    const working = [benchmarkModel("a:free")];

    const refined = await refineBenchmarkCandidates({
      working,
      selectedIds: ["a:free"],
      extraRuns: 2,
      openrouterKey: "key",
      timeoutMs: 100,
      fetchImpl: fetch,
      generate,
      now: () => nowMs,
    });

    expect(refined[0]).toMatchObject({
      successCount: 3,
      medianLatencyMs: 20,
      totalLatencyMs: 140,
    });
  });
});
