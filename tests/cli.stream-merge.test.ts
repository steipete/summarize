import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runCli } from "../src/run.js";
import { makeAssistantMessage, makeTextDeltaStream } from "./helpers/pi-ai-mock.js";

const htmlResponse = (html: string, status = 200) =>
  new Response(html, {
    status,
    headers: { "Content-Type": "text/html" },
  });

function collectStream() {
  let text = "";
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      const value = chunk.toString();
      chunks.push(value);
      text += value;
      callback();
    },
  });
  return { stream, getText: () => text, chunks };
}

const GATEWAY = "https://gateway.example/v1";

const mocks = vi.hoisted(() => ({
  streamSimple: vi.fn(),
  getModel: vi.fn(() => {
    throw new Error("no model");
  }),
}));

vi.mock("@earendil-works/pi-ai/compat", () => ({
  streamSimple: mocks.streamSimple,
  getModel: mocks.getModel,
}));

function writeLiteLlmCache(root: string) {
  const cacheDir = join(root, ".summarize", "cache");
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(
    join(cacheDir, "litellm-model_prices_and_context_window.json"),
    JSON.stringify({
      "gpt-5.2": { input_cost_per_token: 0.00000175, output_cost_per_token: 0.000014 },
    }),
    "utf8",
  );
  writeFileSync(
    join(cacheDir, "litellm-model_prices_and_context_window.meta.json"),
    JSON.stringify({ fetchedAtMs: Date.now() }),
    "utf8",
  );
}

async function runStreamedSummary(
  chunks: string[],
  options?: {
    finalText?: string;
    model?: string;
    env?: Record<string, string>;
    config?: unknown;
    perfTrace?: boolean;
    stdoutIsTty?: boolean;
    writeLiteLlmCatalog?: boolean;
  },
): Promise<{ stderr: string; stdout: string; stdoutChunks: string[] }> {
  mocks.streamSimple.mockReset().mockImplementation(() =>
    makeTextDeltaStream(
      chunks,
      makeAssistantMessage({
        text: options?.finalText ?? chunks.at(-1) ?? "",
        usage: { input: 100, output: 50, totalTokens: 150 },
      }),
    ),
  );

  const root = mkdtempSync(join(tmpdir(), "summarize-stream-merge-"));
  if (options?.writeLiteLlmCatalog !== false) {
    writeLiteLlmCache(root);
  }
  if (options?.config) {
    mkdirSync(join(root, ".summarize"), { recursive: true });
    writeFileSync(join(root, ".summarize", "config.json"), JSON.stringify(options.config), "utf8");
  }
  const globalFetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    throw new Error("unexpected LiteLLM catalog fetch");
  });

  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.url;
    if (url === "https://example.com") {
      return htmlResponse(
        "<!doctype html><html><head><title>Hello</title></head>" +
          "<body><article><p>Hi</p></article></body></html>",
      );
    }
    if (url.endsWith("/v1/chat/completions")) {
      const events = [
        ...chunks.map((content) => ({ choices: [{ delta: { content } }] })),
        { choices: [{ delta: {}, finish_reason: "stop" }] },
      ];
      return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
        headers: { "Content-Type": "text/event-stream" },
      });
    }
    throw new Error(`Unexpected fetch call: ${url}`);
  });

  const stdout = collectStream();
  if (options?.stdoutIsTty) {
    const stream = stdout.stream as unknown as { isTTY?: boolean; columns?: number };
    stream.isTTY = true;
    stream.columns = 80;
  }
  const stderr = collectStream();

  try {
    await runCli(
      [
        "--model",
        options?.model ?? "openai/gpt-5.2",
        "--timeout",
        "2s",
        "--stream",
        "on",
        "--plain",
        "https://example.com",
      ],
      {
        env: {
          HOME: root,
          OPENAI_API_KEY: "test",
          ANTHROPIC_API_KEY: "test",
          GEMINI_API_KEY: "test",
          OPENROUTER_API_KEY: "test",
          ...options?.env,
          ...(options?.perfTrace ? { SUMMARIZE_PERF_TRACE: "1" } : {}),
          ...(options?.stdoutIsTty ? { NO_COLOR: "1" } : {}),
        },
        fetch: fetchMock as unknown as typeof fetch,
        stdout: stdout.stream,
        stderr: stderr.stream,
      },
    );
  } finally {
    globalFetchSpy.mockRestore();
  }

  return { stdout: stdout.getText(), stderr: stderr.getText(), stdoutChunks: stdout.chunks };
}

describe("cli stream chunk merge", () => {
  beforeEach(() => {
    mocks.streamSimple.mockReset();
  });

  it("avoids duplication when chunks are cumulative buffers", async () => {
    const { stdout: out } = await runStreamedSummary(["Hello", "Hello world", "Hello world!"]);
    expect(out).toBe("Hello world!\n");
  }, 20_000);

  it("keeps delta chunks unchanged", async () => {
    const { stdout: out } = await runStreamedSummary(["Hello ", "world", "!"]);
    expect(out).toBe("Hello world!\n");
  }, 20_000);

  it("preserves identical consecutive delta chunks", async () => {
    const { stdout: out } = await runStreamedSummary(["repeat", "repeat"], {
      finalText: "repeatrepeat",
    });
    expect(out).toBe("repeatrepeat\n");
  }, 20_000);

  describe.each([
    "anthropic/claude-sonnet-5-6",
    "google/gemini-2.5-flash",
    "openrouter/openai/gpt-6-luna",
  ])("append-only stream from %s", (model) => {
    it.each([
      ["digits", ["Revenue was $", "10", "0", " million"]],
      ["the first digit", ["1", "10", " million"]],
      ["doubled letters", ["The bal", "loon rose"]],
      ["list markers", ["-", " first\n", "-", " second"]],
      ["the whole text so far", ["had ", "had ", "delays"]],
    ])(
      "keeps deltas that repeat %s",
      async (_name, deltas) => {
        const text = deltas.join("");
        const { stdout: out } = await runStreamedSummary(deltas, { finalText: text, model });
        expect(out).toBe(`${text}\n`);
      },
      20_000,
    );

    it.each([
      ["a lone CR", ["Left\rRight"], "Left\nRight\n"],
      ["CRLF", ["a\r\nb"], "a\nb\n"],
      ["CRLF split across deltas", ["a\r", "\nb"], "a\nb\n"],
      ["a split CRLF before a blank line", ["a\r", "\n\r", "\nb"], "a\n\nb\n"],
      ["a trailing CR", ["a", "b\r"], "ab\n"],
    ])(
      "normalizes %s",
      async (_name, deltas, expected) => {
        const finalText = deltas.join("").trim();
        const { stdout: out } = await runStreamedSummary(deltas, { finalText, model });
        expect(out).toBe(expected);
      },
      20_000,
    );
  });

  it("keeps repeated deltas when the official endpoint is configured explicitly", async () => {
    const { stdout: out } = await runStreamedSummary(["$", "10", "0"], {
      finalText: "$100",
      model: "anthropic/claude-sonnet-5-6",
      env: { ANTHROPIC_BASE_URL: "https://api.anthropic.com/" },
    });
    expect(out).toBe("$100\n");
  }, 20_000);

  describe.each([
    ["ANTHROPIC_BASE_URL", "anthropic/claude-sonnet-5-6", { ANTHROPIC_BASE_URL: GATEWAY }, null],
    ["GOOGLE_BASE_URL", "google/gemini-2.5-flash", { GOOGLE_BASE_URL: GATEWAY }, null],
    ["anthropic.baseUrl", "anthropic/claude-sonnet-5-6", {}, { anthropic: { baseUrl: GATEWAY } }],
    ["google.baseUrl", "google/gemini-2.5-flash", {}, { google: { baseUrl: GATEWAY } }],
    [
      "an OpenRouter-like OPENAI_BASE_URL",
      "openai/gpt-6-luna",
      { OPENAI_BASE_URL: "https://openrouter.ai.gateway.example/v1" },
      null,
    ],
  ])("custom gateway from %s", (_name, model, env, config) => {
    it.each([
      ["a stale snapshot", ["Hello world today", "Hello", "!"], "Hello world today!"],
      ["an overlap", ["Hi! Hello world", "world!"], "Hi! Hello world!"],
    ])(
      "merges %s",
      async (_shape, chunks, text) => {
        const { stdout: out } = await runStreamedSummary(chunks, {
          finalText: text,
          model,
          env,
          config,
        });
        expect(out).toBe(`${text}\n`);
      },
      20_000,
    );
  });

  it("ignores a stale snapshot much shorter than the text so far", async () => {
    const { stdout: out } = await runStreamedSummary(["Hello world today", "Hello"], {
      finalText: "Hello world today",
    });
    expect(out).toBe("Hello world today\n");
  }, 20_000);

  it("merges an overlap much shorter than the text so far", async () => {
    const { stdout: out } = await runStreamedSummary(["Hi! Hello world", "world!"], {
      finalText: "Hi! Hello world!",
    });
    expect(out).toBe("Hi! Hello world!\n");
  }, 20_000);

  it("writes the first plain stdout chunk before a newline arrives", async () => {
    const { stdout: out, stdoutChunks } = await runStreamedSummary(["Hello", " world\n"], {
      stdoutIsTty: true,
      writeLiteLlmCatalog: false,
    });

    expect(out).toBe("Hello world\n");
    expect(stdoutChunks[0]).toBe("Hello");
    expect(stdoutChunks[1]).toBe(" world\n");
  }, 20_000);

  it("handles mixed delta then cumulative chunks", async () => {
    const { stdout: out } = await runStreamedSummary(["Hello ", "world", "Hello world!!"]);
    expect(out).toBe("Hello world!!\n");
  }, 20_000);

  it("treats near-prefix cumulative chunks as replacements", async () => {
    const { stdout: out } = await runStreamedSummary(["Hello world.", "Hello world!"]);
    expect(out).toBe("Hello world!\n");
  }, 20_000);

  it("ignores regressions where a later chunk is a shorter prefix", async () => {
    const { stdout: out } = await runStreamedSummary(["Hello world", "Hello"]);
    expect(out).toBe("Hello world\n");
  }, 20_000);

  it("merges overlapping suffix/prefix chunks without duplication", async () => {
    const { stdout: out } = await runStreamedSummary(["Hello world", "world!"]);
    expect(out).toBe("Hello world!\n");
  }, 20_000);

  it("treats near-prefix edits as replacements (prefix threshold)", async () => {
    const prev = "abcdefghijklmnopqrst";
    const next = "abcdefghijklmnopqrsu";
    const { stdout: out } = await runStreamedSummary([prev, next]);
    expect(out).toBe(`${next}\n`);
  }, 20_000);

  it("does not fetch the LiteLLM catalog on the fixed-model stream path when cache is missing", async () => {
    const { stdout: out } = await runStreamedSummary(["Hello"], {
      writeLiteLlmCatalog: false,
    });

    expect(out).toBe("Hello\n");
  }, 20_000);

  it("prints an opt-in performance trace with first output timing", async () => {
    const { stderr, stdout } = await runStreamedSummary(["Hello"], {
      perfTrace: true,
      writeLiteLlmCatalog: false,
    });

    expect(stdout).toBe("Hello\n");
    expect(stderr).toContain("[summarize:perf]");
    expect(stderr).toContain("summary:first-delta");
    expect(stderr).toContain("stdout:first-write");
  }, 20_000);
});
