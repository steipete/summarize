import { afterEach, describe, expect, it, vi } from "vitest";
import { runCli } from "../src/run.js";
import { cliHomeWithPrices, fetchExampleArticle } from "./helpers/cli-home.js";
import { makeAssistantMessage, makeTextDeltaStream } from "./helpers/pi-ai-mock.js";
import { captureStream } from "./helpers/streams.js";

const streamSimple = vi.hoisted(() => vi.fn());
vi.mock("@earendil-works/pi-ai/compat", () => ({
  streamSimple,
  completeSimple: vi.fn(),
  getModel: () => {
    throw new Error("no model");
  },
}));

describe("cli finish line + metrics", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    {
      model: "openai/gpt-5.2",
      key: "OPENAI_API_KEY",
      prices: { input_cost_per_token: 0.00000175, output_cost_per_token: 0.000014 },
      chunks: ["Hello", " world"],
      usage: { input: 123_456, output: 7_890 },
      cost: "$0.3265",
      tokens: "↑123k ↓7.9k Δ131k",
    },
    {
      model: "xai/grok-4-fast-non-reasoning",
      key: "XAI_API_KEY",
      prices: { input_cost_per_token: 0.000001, output_cost_per_token: 0.000001 },
      chunks: ["Hi"],
      usage: { input: 10, output: 10 },
      cost: "$0.0000",
      tokens: "↑10 ↓10 Δ20",
    },
  ])(
    "streams $model and prints $tokens with cost $cost",
    async ({ model, key, prices, chunks, usage, cost, tokens }) => {
      const text = chunks.join("");
      streamSimple.mockImplementationOnce(() =>
        makeTextDeltaStream(chunks, makeAssistantMessage({ text, usage })),
      );
      // Exercise lookup of an unprefixed LiteLLM model key.
      const home = cliHomeWithPrices({ [model.split("/")[1]]: prices });
      const catalog = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("unexpected catalog fetch"));
      const stdout = captureStream();
      const stderr = captureStream();
      await runCli(
        [
          "--model",
          model,
          "--timeout",
          "2s",
          "--stream",
          "auto",
          "--plain",
          "--metrics",
          "detailed",
          "https://example.com",
        ],
        {
          env: { HOME: home, [key]: "test" },
          fetch: fetchExampleArticle,
          stdout: Object.assign(stdout.stream, { isTTY: true, columns: 80 }),
          stderr: stderr.stream,
        },
      );
      expect(catalog).not.toHaveBeenCalled();
      expect(stdout.getText()).toBe(`${text}\n`);
      const err = stderr.getText();
      expect(err).toContain(cost);
      expect(err).toContain(tokens);
      for (const field of [
        "estimated=",
        "calls=",
        "metrics llm provider=",
        "firecrawl=",
        "apify=",
        "strategy=",
        "chunks=",
      ]) {
        expect(err).not.toContain(field);
      }
    },
  );
});
