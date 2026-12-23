import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  loadCachedLiteLlmCatalog,
  loadLiteLlmCatalog,
  resolveLiteLlmMaxInputTokensForModelId,
  resolveLiteLlmMaxOutputTokensForModelId,
  resolveLiteLlmPricingForModelId,
} from "../src/pricing/litellm.js";

describe("LiteLLM pricing catalog", () => {
  it("keeps OpenRouter routing hints separate from catalog variants", () => {
    const id = "openrouter/anthropic/claude-sonnet-5.6";
    const catalog = {
      [id]: { input_cost_per_token: 2e-6, output_cost_per_token: 10e-6 },
      [`${id}:floor`]: { input_cost_per_token: 1e-6, output_cost_per_token: 5e-6 },
    };
    expect(resolveLiteLlmPricingForModelId(catalog, `${id}:floor`)?.inputUsdPerToken).toBe(1e-6);
    expect(resolveLiteLlmPricingForModelId(catalog, `${id}:exacto`)?.inputUsdPerToken).toBe(2e-6);
    expect(resolveLiteLlmPricingForModelId(catalog, `${id}:batch`)).toBeNull();
  });
  it("uses gateway hourly cache rates for each Haiku tier", () => {
    const id = "us.anthropic.claude-haiku-5-5";
    const catalog = {
      [id]: {
        input_cost_per_token: 0.11e-6,
        output_cost_per_token: 0.55e-6,
        cache_creation_input_token_cost_above_1hr: 0.24e-6,
        input_cost_per_token_above_100k_tokens: 0.55e-6,
        output_cost_per_token_above_100k_tokens: 2.75e-6,
        cache_creation_input_token_cost_above_1hr_above_100k_tokens: 1.2e-6,
      },
    };
    expect(resolveLiteLlmPricingForModelId(catalog, id, 100_000)?.cacheCreation1hUsdPerToken).toBe(
      0.24e-6,
    );
    expect(resolveLiteLlmPricingForModelId(catalog, id, 100_001)?.cacheCreation1hUsdPerToken).toBe(
      1.2e-6,
    );
  });
  it.each(["global.anthropic.claude-opus-5-5", "global.anthropic.claude-opus-5-6"])(
    "prefers a gateway's price for %s",
    (id) => {
      const catalog = { [id]: { input_cost_per_token: 4.8e-6, output_cost_per_token: 24e-6 } };
      expect(resolveLiteLlmPricingForModelId(catalog, `anthropic/${id}`)).toMatchObject({
        inputUsdPerToken: 4.8e-6,
        outputUsdPerToken: 24e-6,
      });
    },
  );
  it("does not assume a billing region from a bare Bedrock wire ID", () => {
    const id = "anthropic.claude-sonnet-5-5";
    const catalog = {
      [id]: { input_cost_per_token: 2e-6, output_cost_per_token: 10e-6 },
      [`us-gov.${id}`]: { input_cost_per_token: 2.4e-6, output_cost_per_token: 12e-6 },
    };
    expect(resolveLiteLlmPricingForModelId(catalog, id)).toBeNull();
    expect(resolveLiteLlmPricingForModelId(catalog, `anthropic/${id}`)).toBeNull();
  });
  it.each(["us-gov.anthropic.claude-opus-5-6", "us-gov.anthropic.claude-sonnet-5-5"])(
    "requires a matching catalog rate for %s",
    (id) => {
      expect(resolveLiteLlmPricingForModelId({}, id)).toBeNull();
      expect(resolveLiteLlmMaxInputTokensForModelId({}, id)).toBe(1_000_000);
      expect(
        resolveLiteLlmPricingForModelId(
          { [id]: { input_cost_per_token: 6e-6, output_cost_per_token: 30e-6 } },
          id,
        )?.inputUsdPerToken,
      ).toBe(6e-6);
    },
  );
  it.each(["openrouter", "openai"])("keeps distinct Claude gateway prices on %s", (prefix) => {
    const catalog = {
      "openrouter/anthropic/claude-sonnet-5.6": {
        input_cost_per_token: 3e-6,
        output_cost_per_token: 15e-6,
        cache_read_input_token_cost: 0.4e-6,
      },
    };
    expect(
      resolveLiteLlmPricingForModelId(catalog, `${prefix}/anthropic/claude-sonnet-5.6`),
    ).toMatchObject({
      inputUsdPerToken: 3e-6,
      outputUsdPerToken: 15e-6,
      cachedInputUsdPerToken: 0.4e-6,
    });
    expect(
      resolveLiteLlmPricingForModelId(catalog, "anthropic/claude-sonnet-5-6")?.inputUsdPerToken,
    ).toBe(2e-6);
  });
  it("never applies a cached regional base rate to long Haiku prompts", () => {
    const id = "ca.anthropic.claude-haiku-5-5";
    const base = { input_cost_per_token: 0.11e-6, output_cost_per_token: 0.55e-6 };
    const tiered = {
      ...base,
      input_cost_per_token_above_100k_tokens: 0.6e-6,
      output_cost_per_token_above_100k_tokens: 3e-6,
    };
    expect(
      resolveLiteLlmPricingForModelId({ [id]: base }, id, 100_001)?.inputUsdPerToken,
    ).toBeCloseTo(0.55e-6, 12);
    expect(resolveLiteLlmPricingForModelId({ [id]: tiered }, id, 100_001)?.inputUsdPerToken).toBe(
      0.6e-6,
    );
    expect(resolveLiteLlmPricingForModelId({ [id]: tiered }, id, 100_000)?.inputUsdPerToken).toBe(
      0.11e-6,
    );
  });
  it("prefers regional Bedrock prices and falls back to the regional premium", () => {
    const id = "us.anthropic.claude-opus-5-5";
    expect(resolveLiteLlmPricingForModelId({}, id)?.inputUsdPerToken).toBeCloseTo(4.4e-6, 12);
    expect(
      resolveLiteLlmPricingForModelId(
        { [id]: { input_cost_per_token: 5e-6, output_cost_per_token: 25e-6 } },
        `anthropic/${id}`,
      ),
    ).toMatchObject({ inputUsdPerToken: 5e-6, outputUsdPerToken: 25e-6 });
    expect(
      resolveLiteLlmPricingForModelId({}, "global.anthropic.claude-opus-5-6")?.inputUsdPerToken,
    ).toBe(4e-6);
  });
  it.each([
    ["gpt-6-astra", 10, 50],
    ["gpt-6-sol", 2, 10],
    ["gpt-6-luna", 0.1, 0.5],
    ["gpt-6.1-sol", 2, 10],
    ["gpt-6.1-terra", 1, 5],
    ["gpt-6.2-astra", 8, 40],
    ["gpt-6.2-sol", 2, 10],
    ["gpt-6.3-astra", 8, 40],
  ] as const)("knows published %s prices and limits without a cache", (id, input, output) => {
    expect(resolveLiteLlmPricingForModelId({}, `openai/${id}`)).toEqual({
      inputUsdPerToken: input / 1_000_000,
      outputUsdPerToken: output / 1_000_000,
    });
    expect(resolveLiteLlmMaxInputTokensForModelId({}, `openai/${id}`)).toBe(922_000);
    expect(resolveLiteLlmMaxOutputTokensForModelId({}, `openai/${id}`)).toBe(128_000);
    expect(resolveLiteLlmPricingForModelId({}, `openrouter/openai/${id}`)).toBeNull();
  });
  it("resolves pricing for common gateway-style ids", () => {
    const catalog = {
      "gpt-5.2": { input_cost_per_token: 0.00000175, output_cost_per_token: 0.000014 },
      "claude-sonnet-4-5": { input_cost_per_token: 0.000003, output_cost_per_token: 0.000015 },
      "gemini-3-flash-preview": {
        input_cost_per_token: 0.0000001,
        output_cost_per_token: 0.0000002,
      },
      "xai/grok-4-fast-non-reasoning": {
        input_cost_per_token: 0.0000002,
        output_cost_per_token: 0.0000005,
      },
    };

    expect(resolveLiteLlmPricingForModelId(catalog, "openai/gpt-5.2")).toEqual({
      inputUsdPerToken: 0.00000175,
      outputUsdPerToken: 0.000014,
    });
    expect(resolveLiteLlmPricingForModelId(catalog, "anthropic/claude-sonnet-4-5")).toEqual({
      inputUsdPerToken: 0.000003,
      outputUsdPerToken: 0.000015,
    });
    expect(resolveLiteLlmPricingForModelId(catalog, "google/gemini-3-flash-preview")).toEqual({
      inputUsdPerToken: 0.0000001,
      outputUsdPerToken: 0.0000002,
    });
    expect(resolveLiteLlmPricingForModelId(catalog, "xai/grok-4-fast-non-reasoning")).toEqual({
      inputUsdPerToken: 0.0000002,
      outputUsdPerToken: 0.0000005,
    });

    const catalogNoPrefix = {
      "grok-4-fast-non-reasoning": {
        input_cost_per_token: 0.00000021,
        output_cost_per_token: 0.00000051,
      },
    };
    expect(
      resolveLiteLlmPricingForModelId(catalogNoPrefix, "xai/grok-4-fast-non-reasoning"),
    ).toEqual({
      inputUsdPerToken: 0.00000021,
      outputUsdPerToken: 0.00000051,
    });
  });

  it("returns null when token costs are missing", () => {
    const catalog = {
      "gpt-5.2": { input_cost_per_token: 0.1 },
    };
    expect(resolveLiteLlmPricingForModelId(catalog, "openai/gpt-5.2")).toBeNull();
  });

  it("treats 0/0 costs as unknown (not free)", () => {
    const catalog = {
      "grok-4-fast-non-reasoning": { input_cost_per_token: 0, output_cost_per_token: 0 },
    };
    expect(resolveLiteLlmPricingForModelId(catalog, "xai/grok-4-fast-non-reasoning")).toBeNull();
  });

  it("resolves max output tokens for gateway-style ids", () => {
    const catalog = {
      "gpt-5.2": { max_output_tokens: 16384 },
      "claude-opus-4-5": { max_tokens: 8192 },
      "gemini-3-flash-preview": { max_output_tokens: "32768" },
      "grok-4-fast-non-reasoning": { max_output_tokens: 4096 },
    };

    expect(resolveLiteLlmMaxOutputTokensForModelId(catalog, "openai/gpt-5.2")).toBe(16384);
    expect(resolveLiteLlmMaxOutputTokensForModelId(catalog, "anthropic/claude-opus-4-5")).toBe(
      8192,
    );
    expect(resolveLiteLlmMaxOutputTokensForModelId(catalog, "google/gemini-3-flash-preview")).toBe(
      32768,
    );
    expect(resolveLiteLlmMaxOutputTokensForModelId(catalog, "xai/grok-4-fast-non-reasoning")).toBe(
      4096,
    );
  });

  it("resolves max input tokens for gateway-style ids", () => {
    const catalog = {
      "gpt-5.2": { max_input_tokens: 128_000 },
      "claude-opus-4-5": { max_input_tokens: "200000" },
      "gemini-3-flash-preview": { max_input_tokens: 1_000_000 },
      "grok-4-fast-non-reasoning": { max_input_tokens: 131072 },
    };

    expect(resolveLiteLlmMaxInputTokensForModelId(catalog, "openai/gpt-5.2")).toBe(128_000);
    expect(resolveLiteLlmMaxInputTokensForModelId(catalog, "anthropic/claude-opus-4-5")).toBe(
      200000,
    );
    expect(resolveLiteLlmMaxInputTokensForModelId(catalog, "google/gemini-3-flash-preview")).toBe(
      1_000_000,
    );
    expect(resolveLiteLlmMaxInputTokensForModelId(catalog, "xai/grok-4-fast-non-reasoning")).toBe(
      131072,
    );
  });

  it("retains fetched pricing without HOME or a disk cache", async () => {
    const catalog = {
      "gpt-5.2": { input_cost_per_token: 0.1, output_cost_per_token: 0.2 },
    };
    const fetchMock = vi.fn(async () => Response.json(catalog));

    const result = await loadLiteLlmCatalog({
      env: {},
      fetchImpl: fetchMock,
    });
    expect(result.source).toBe("network");
    expect(result.catalog).toEqual(catalog);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await loadCachedLiteLlmCatalog({ env: {} })).toBeNull();
  });

  it("honors TOKENTALLY_CACHE_DIR when set", async () => {
    const root = mkdtempSync(join(tmpdir(), "summarize-litellm-"));
    const cacheDir = join(root, "tokentally-cache");
    mkdirSync(cacheDir, { recursive: true });

    const catalogPath = join(cacheDir, "litellm-model_prices_and_context_window.json");
    const metaPath = join(cacheDir, "litellm-model_prices_and_context_window.meta.json");

    writeFileSync(
      catalogPath,
      JSON.stringify({ "gpt-5.2": { input_cost_per_token: 0.1, output_cost_per_token: 0.2 } }),
      "utf8",
    );
    writeFileSync(metaPath, JSON.stringify({ fetchedAtMs: 1_000 }), "utf8");

    const fetchMock = vi.fn(async () => {
      throw new Error("unexpected fetch");
    });
    const result = await loadLiteLlmCatalog({
      env: { HOME: join(root, "unused-home"), TOKENTALLY_CACHE_DIR: cacheDir },
      fetchImpl: fetchMock as unknown as typeof fetch,
      nowMs: 2_000,
    });

    expect(result.source).toBe("cache");
    expect(fetchMock).toHaveBeenCalledTimes(0);
  });

  it("ignores empty TOKENTALLY_CACHE_DIR values", async () => {
    const root = mkdtempSync(join(tmpdir(), "summarize-litellm-"));
    const cacheDir = join(root, ".summarize", "cache");
    mkdirSync(cacheDir, { recursive: true });

    const catalogPath = join(cacheDir, "litellm-model_prices_and_context_window.json");
    const metaPath = join(cacheDir, "litellm-model_prices_and_context_window.meta.json");

    writeFileSync(
      catalogPath,
      JSON.stringify({ "gpt-5.2": { input_cost_per_token: 0.1, output_cost_per_token: 0.2 } }),
      "utf8",
    );
    writeFileSync(metaPath, JSON.stringify({ fetchedAtMs: 1_000 }), "utf8");

    const fetchMock = vi.fn(async () => {
      throw new Error("unexpected fetch");
    });
    const result = await loadLiteLlmCatalog({
      env: { HOME: root, TOKENTALLY_CACHE_DIR: "   " },
      fetchImpl: fetchMock as unknown as typeof fetch,
      nowMs: 2_000,
    });

    expect(result.source).toBe("cache");
    expect(fetchMock).toHaveBeenCalledTimes(0);
  });

  it("loads from cache when fresh", async () => {
    const root = mkdtempSync(join(tmpdir(), "summarize-litellm-"));
    const cacheDir = join(root, ".summarize", "cache");
    mkdirSync(cacheDir, { recursive: true });

    const catalogPath = join(cacheDir, "litellm-model_prices_and_context_window.json");
    const metaPath = join(cacheDir, "litellm-model_prices_and_context_window.meta.json");

    writeFileSync(
      catalogPath,
      JSON.stringify({ "gpt-5.2": { input_cost_per_token: 0.1, output_cost_per_token: 0.2 } }),
      "utf8",
    );
    writeFileSync(metaPath, JSON.stringify({ fetchedAtMs: 1_000 }), "utf8");

    const fetchMock = vi.fn(async () => Response.json({}, { status: 500 }));
    const result = await loadLiteLlmCatalog({
      env: { HOME: root },
      fetchImpl: fetchMock as unknown as typeof fetch,
      nowMs: 1_000 + 1000,
    });
    expect(result.source).toBe("cache");
    expect(fetchMock).toHaveBeenCalledTimes(0);
    expect(resolveLiteLlmPricingForModelId(result.catalog ?? {}, "openai/gpt-5.2")).toEqual({
      inputUsdPerToken: 0.1,
      outputUsdPerToken: 0.2,
    });
  });

  it("loads cached catalog without revalidating stale metadata", async () => {
    const root = mkdtempSync(join(tmpdir(), "summarize-litellm-"));
    const cacheDir = join(root, ".summarize", "cache");
    mkdirSync(cacheDir, { recursive: true });

    writeFileSync(
      join(cacheDir, "litellm-model_prices_and_context_window.json"),
      JSON.stringify({ "gpt-5.2": { input_cost_per_token: 0.1, output_cost_per_token: 0.2 } }),
      "utf8",
    );
    writeFileSync(
      join(cacheDir, "litellm-model_prices_and_context_window.meta.json"),
      JSON.stringify({ fetchedAtMs: 1 }),
      "utf8",
    );

    const catalog = await loadCachedLiteLlmCatalog({ env: { HOME: root } });

    expect(resolveLiteLlmPricingForModelId(catalog ?? {}, "openai/gpt-5.2")).toEqual({
      inputUsdPerToken: 0.1,
      outputUsdPerToken: 0.2,
    });
  });

  it("revalidates stale cache with 304", async () => {
    const root = mkdtempSync(join(tmpdir(), "summarize-litellm-"));
    const cacheDir = join(root, ".summarize", "cache");
    mkdirSync(cacheDir, { recursive: true });

    const catalogPath = join(cacheDir, "litellm-model_prices_and_context_window.json");
    const metaPath = join(cacheDir, "litellm-model_prices_and_context_window.meta.json");

    writeFileSync(
      catalogPath,
      JSON.stringify({ "gpt-5.2": { input_cost_per_token: 0.1, output_cost_per_token: 0.2 } }),
      "utf8",
    );
    writeFileSync(metaPath, JSON.stringify({ fetchedAtMs: 1, etag: '"abc"' }), "utf8");

    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect((init?.headers as Record<string, string> | undefined)?.["if-none-match"]).toBe(
        '"abc"',
      );
      return new Response(null, { status: 304, headers: { etag: '"abc"' } });
    });

    const result = await loadLiteLlmCatalog({
      env: { HOME: root },
      fetchImpl: fetchMock as unknown as typeof fetch,
      nowMs: 1 + 8 * 24 * 60 * 60 * 1000,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.source).toBe("cache");
    expect(result.catalog).not.toBeNull();
  });

  it("downloads and caches when missing", async () => {
    const root = mkdtempSync(join(tmpdir(), "summarize-litellm-"));
    const fetchMock = vi.fn(async () =>
      Response.json(
        { "gpt-5.2": { input_cost_per_token: 0.1, output_cost_per_token: 0.2 } },
        { status: 200, headers: { etag: '"x"', "last-modified": "y" } },
      ),
    );

    const result = await loadLiteLlmCatalog({
      env: { HOME: root },
      fetchImpl: fetchMock as unknown as typeof fetch,
      nowMs: 123,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.source).toBe("network");

    const cached = await loadLiteLlmCatalog({
      env: { HOME: root },
      fetchImpl: vi.fn(async () => Response.json({}, { status: 500 })) as unknown as typeof fetch,
      nowMs: 123 + 1000,
    });
    expect(cached.source).toBe("cache");
    expect(resolveLiteLlmPricingForModelId(cached.catalog ?? {}, "gpt-5.2")).toEqual({
      inputUsdPerToken: 0.1,
      outputUsdPerToken: 0.2,
    });
  });
});
