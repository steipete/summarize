import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { executeSummarize } from "../src/application/execute-summarize.js";
import { createEventSummaryStreamHandler } from "../src/application/url-runtime.js";
import { mergeStreamingChunk } from "../src/engine/streaming.js";
import { createEmptyRunOverrides } from "../src/run/run-settings.js";
import { makeAssistantMessage, makeTextDeltaStream } from "./helpers/pi-ai-mock.js";

const mocks = vi.hoisted(() => ({
  streamSimple: vi.fn(),
  getModel: vi.fn(() => {
    throw new Error("no model");
  }),
}));

vi.mock("@earendil-works/pi-ai/compat", () => mocks);

async function runDaemonSummary(model: string, deltas: string[]): Promise<string[]> {
  mocks.streamSimple.mockImplementation(() =>
    makeTextDeltaStream(deltas, makeAssistantMessage({ text: deltas.join("") })),
  );
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url !== "https://openrouter.ai/api/v1/chat/completions") {
      throw new Error(`Unexpected fetch call: ${url}`);
    }
    const events = [
      ...deltas.map((content) => ({ choices: [{ delta: { content } }] })),
      { choices: [{ delta: {}, finish_reason: "stop" }] },
    ];
    return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
      headers: { "Content-Type": "text/event-stream" },
    });
  });
  const root = mkdtempSync(join(tmpdir(), "summarize-daemon-stream-"));
  const chunks: string[] = [];
  const result = await executeSummarize(
    {
      input: {
        kind: "visible-page",
        url: "https://example.com/article",
        title: "Hello",
        text: "Content",
        truncated: false,
      },
      modelOverride: model,
      promptOverride: null,
      lengthRaw: "xl",
      languageRaw: "auto",
      format: "text",
      overrides: createEmptyRunOverrides(),
      extractOnly: false,
      slides: null,
    },
    {
      runId: "stream-test",
      env: {
        HOME: root,
        ANTHROPIC_API_KEY: "test",
        GEMINI_API_KEY: "test",
        OPENROUTER_API_KEY: "test",
      },
      fetch: fetchMock as unknown as typeof fetch,
      execFile: vi.fn(),
      cache: { mode: "bypass", store: null, ttlMs: 0, maxBytes: 0, path: null },
      mediaCache: null,
    },
    (event) => {
      if (event.type === "summary-delta") chunks.push(event.text);
    },
  );
  if (result.kind !== "summary") throw new Error("expected summary result");
  return chunks;
}

describe("daemon summary stream", () => {
  it("sends full snapshots for corrected cumulative chunks", async () => {
    const chunks: string[] = [];
    const stream = createEventSummaryStreamHandler((event) => {
      if (event.type === "summary-delta") chunks.push(event.text);
    });

    expect(
      await stream.onChunk({
        streamed: "\n\nHello worlt",
        prevStreamed: "",
        appended: "\n\nHello worlt",
      }),
    ).toBe(true);
    expect(
      await stream.onChunk({
        streamed: "\n\nHello world",
        prevStreamed: "\n\nHello worlt",
        appended: "d",
      }),
    ).toBe(true);
    expect(
      await stream.onChunk({
        streamed: "\n\nHello world!",
        prevStreamed: "\n\nHello world",
        appended: "!",
      }),
    ).toBe(true);

    let clientText = "";
    for (const chunk of chunks) {
      clientText = mergeStreamingChunk(clientText, chunk).next;
    }
    expect(chunks).toEqual(["Hello worlt", "Hello world", "!"]);
    expect(clientText).toBe("Hello world!");
  });

  it("strips leading blank lines from the first emitted chunk", async () => {
    const chunks: string[] = [];
    const stream = createEventSummaryStreamHandler((event) => {
      if (event.type === "summary-delta") chunks.push(event.text);
    });

    expect(
      await stream.onChunk({
        streamed: "\n\nSummary",
        prevStreamed: "",
        appended: "\n\nSummary",
      }),
    ).toBe(true);
    expect(chunks).toEqual(["Summary"]);
  });

  // Extension clients merge these chunks again, so splitting them differently can lose text.
  it.each([
    "anthropic/claude-sonnet-5-6",
    "google/gemini-2.5-flash",
    "openrouter/openai/gpt-6-luna",
  ])(
    "sends a repeated suffix from %s as one chunk",
    async (model) => {
      const chunks = await runDaemonSummary(model, ["10 users\nRevenue: $", "1", "1"]);
      expect(chunks).toEqual(["10 users\nRevenue: $", "11", "\n"]);
      const clientText = chunks.reduce((text, chunk) => mergeStreamingChunk(text, chunk).next, "");
      expect(clientText).toBe("10 users\nRevenue: $11\n");
    },
    20_000,
  );
});
