import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refreshFree } from "../src/refresh-free.js";
import { captureStream } from "./helpers/streams.js";

const llmMocks = vi.hoisted(() => ({
  generateTextWithModelId: vi.fn(),
}));

vi.mock("../src/llm/generate-text.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/llm/generate-text.js")>();
  return {
    ...actual,
    generateTextWithModelId: llmMocks.generateTextWithModelId,
  };
});

function buildModelsPayload(ids: string[]) {
  return {
    data: ids.map((id, index) => ({
      id,
      name: id,
      context_length: 8192,
      created: Math.floor((Date.now() - index * 24 * 60 * 60 * 1000) / 1000),
      top_provider: { max_completion_tokens: 1024 },
      supported_parameters: ["temperature", "max_tokens"],
      architecture: { modality: "text" },
    })),
  };
}

describe("refresh-free", () => {
  let home: string;
  const generate = llmMocks.generateTextWithModelId;

  beforeEach(async () => {
    generate.mockReset().mockResolvedValue({ text: "OK" });
    home = await mkdtemp(join(tmpdir(), "summarize-refresh-free-"));
  });
  afterEach(async () => {
    vi.useRealTimers();
    await rm(home, { recursive: true, force: true });
  });

  function setup(ids = ["a/model:free"]) {
    const { stream: stdout, getText: readStdout } = captureStream();
    const { stream: stderr, getText: readStderr } = captureStream();
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      expect(String(input)).toBe("https://openrouter.ai/api/v1/models");
      return Response.json(buildModelsPayload(ids));
    });
    const env: Record<string, string> = {
      HOME: home,
      OPENROUTER_API_KEY: "KEY",
      SUMMARIZE_LOCALE: "en",
    };
    const configPath = join(home, ".summarize", "config.json");
    const readConfig = async () => JSON.parse(await readFile(configPath, "utf8"));
    const run = (options: Parameters<typeof refreshFree>[0]["options"] = {}, verbose = false) =>
      refreshFree({ env, fetchImpl, stdout, stderr, verbose, options: { runs: 0, ...options } });
    return { run, env, fetchImpl, stderr, readStdout, readStderr, configPath, readConfig };
  }

  it("requires an OpenRouter key before fetching the catalog", async () => {
    const { run, env, fetchImpl } = setup();
    delete env.OPENROUTER_API_KEY;
    await expect(run()).rejects.toThrow(/Missing OPENROUTER_API_KEY/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("propagates catalog HTTP failures", async () => {
    const { run, fetchImpl } = setup();
    fetchImpl.mockResolvedValueOnce(new Response("nope", { status: 500 }));
    await expect(run()).rejects.toThrow("OpenRouter /models failed: HTTP 500");
  });

  it("writes only the selected free models and sets the default on request", async () => {
    const { run, readStdout, readConfig } = setup(["a/model:free", "b/model:free"]);
    await run({ smart: 1, maxCandidates: 1, setDefault: true });
    expect(readStdout()).toContain("Wrote");
    const config = await readConfig();
    expect(config.model).toBe("free");
    expect(config.models.free.rules[0].candidates).toEqual([
      expect.stringMatching(/^openrouter\/[ab]\/model:free$/),
    ]);
  });

  it.each([
    [180, /no :free models from the last 180 days/i],
    [0, /returned no :free models$/i],
  ] as const)("explains an empty catalog with an age limit of %i", async (maxAgeDays, message) => {
    await expect(setup(["a/model:paid"]).run({ maxAgeDays })).rejects.toThrow(message);
    expect(generate).not.toHaveBeenCalled();
  });

  it.each([
    ["{\n// nope\n}\n", /comments are not allowed/i],
    ["{\n/* nope */\n}\n", /comments are not allowed/i],
    ['{"models":"nope"}', /"models" must be an object/i],
    ["[]", /expected an object at the top level/i],
  ] as const)("preserves invalid config %s", async (raw, message) => {
    const { configPath, run } = setup();
    await mkdir(join(home, ".summarize"), { recursive: true });
    await writeFile(configPath, raw);
    await expect(run({ maxCandidates: 1 })).rejects.toThrow(message);
    expect(await readFile(configPath, "utf8")).toBe(raw);
  });

  it("names the old, undated and undersized models excluded in verbose output", async () => {
    const { fetchImpl, run, readStderr } = setup();
    const now = Math.floor(Date.now() / 1000);
    fetchImpl.mockResolvedValueOnce(
      Response.json({
        data: [
          { id: "a/model-70b:free", name: "A 70B", created: now },
          { id: "b/model-1b:free", name: "B 1B", created: now },
          { id: "c/model-70b:free", name: "C 70B old", created: now - 400 * 86400 },
          { id: "d/model-70b:free", name: "D 70B missing created" },
        ],
      }),
    );
    await run({ maxCandidates: 1, smart: 1, maxAgeDays: 180, minParamB: 27 }, true);
    const out = readStderr();
    expect(out).toContain("filtered");
    for (const id of ["b/model-1b:free", "c/model-70b:free", "d/model-70b:free"])
      expect(out).toContain("skip " + id);
    expect(generate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ modelId: "openai/a/model-70b:free" }),
    );
  });

  it("distinguishes the daily quota from unavailable providers", async () => {
    const { run, readStderr } = setup(["a/model:free", "b/model:free", "c/model:free"]);
    generate
      .mockRejectedValueOnce(new Error("Rate limit exceeded: per-day free-models-per-day"))
      .mockRejectedValueOnce(new Error("No allowed providers are available"));
    await run({ maxCandidates: 1, smart: 1, concurrency: 1 });
    const out = readStderr();
    expect(out).toContain("results");
    expect(out).toContain("per-day");
    expect(out).toContain("rateLimitDay=1");
    expect(out).toContain("noProviders=1");
  });

  it("clears TTY progress before reporting the completed probe", async () => {
    const { run, env, stderr, readStderr } = setup();
    Object.assign(stderr, { isTTY: true });
    env.FORCE_COLOR = "1";
    await run({ maxCandidates: 1, smart: 1, concurrency: 1 });
    expect(readStderr()).toContain("\x1b[2K\rRefresh Free: tested 1/1");
    expect(readStderr()).toContain("ok a/model:free");
  });

  it("keeps the initial latency when refinement fails for one candidate", async () => {
    const { run, readStderr, readConfig } = setup(["a/model:free", "b/model:free"]);
    let seen = 0;
    generate.mockImplementation(async ({ modelId }: { modelId: string }) => {
      if (++seen > 2 && modelId.includes("b/model:free")) throw new Error("provider error");
      return { text: "OK" };
    });
    await run({ runs: 1, maxCandidates: 2, smart: 1, concurrency: 1 });
    expect(generate).toHaveBeenCalledTimes(4);
    expect(readStderr()).toMatch(/b\/model:free Δ .*\(n=1\)/);
    expect((await readConfig()).models.free.rules[0].candidates).toEqual([
      "openrouter/a/model:free",
      "openrouter/b/model:free",
    ]);
  });

  it.each(["Rate limit exceeded: free-models-per-min", "Rate limit exceeded"])(
    "retries once for %s",
    async (message) => {
      vi.useFakeTimers();
      const { run, readStderr } = setup();
      generate.mockRejectedValueOnce(new Error(message));
      const pending = run({ maxCandidates: 1, concurrency: 1, timeoutMs: 10 });
      await vi.advanceTimersByTimeAsync(70_000);
      await pending;
      expect(generate).toHaveBeenCalledTimes(2);
      expect(readStderr()).toContain("rate limit hit; sleeping");
    },
  );

  it("fails when no candidate works", async () => {
    generate.mockRejectedValue(new Error("provider error"));
    const { run } = setup(["a/model:free", "b/model:free"]);
    await expect(run({ maxCandidates: 2, smart: 1, concurrency: 1 })).rejects.toThrow(
      /No working :free models found/i,
    );
  });

  it("infers parameter counts from e2b and decimal model IDs", async () => {
    const { run, readConfig } = setup(["x/model-e2b:free", "y/model-1.5b:free", "z/model-3b:free"]);
    await run({ maxCandidates: 10, smart: 10, concurrency: 1, minParamB: 2, maxAgeDays: 0 });
    expect((await readConfig()).models.free.rules[0].candidates.sort()).toEqual([
      "openrouter/x/model-e2b:free",
      "openrouter/z/model-3b:free",
    ]);
  });
});
