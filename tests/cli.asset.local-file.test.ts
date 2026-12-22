import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { runCli } from "../src/run.js";
import { cliHomeWithPrices } from "./helpers/cli-home.js";
import { makeAssistantMessage, makeTextDeltaStream } from "./helpers/pi-ai-mock.js";
import { captureStream as collectStream } from "./helpers/streams.js";

const mocks = vi.hoisted(() => ({
  streamSimple: vi.fn(),
  completeSimple: vi.fn(),
  getModel: vi.fn(() => {
    throw new Error("no model");
  }),
}));

mocks.streamSimple.mockImplementation(() =>
  makeTextDeltaStream(
    ["OK"],
    makeAssistantMessage({ text: "OK", usage: { input: 10, output: 2, totalTokens: 12 } }),
  ),
);

vi.mock("@earendil-works/pi-ai/compat", () => ({
  streamSimple: mocks.streamSimple,
  completeSimple: mocks.completeSimple,
  getModel: mocks.getModel,
}));

const gpt = "openai/gpt-5.2";
const unexpectedFetch = vi.fn<typeof fetch>(async () => {
  throw new Error("unexpected fetch");
});

function runLocal(
  filename: string,
  data: string | Buffer,
  model: string,
  env: Record<string, string>,
  flags: string[],
  tokenLimit?: number,
) {
  const root = cliHomeWithPrices({
    "gpt-5.2": {
      input_cost_per_token: 0.00000175,
      output_cost_per_token: 0.000014,
      max_input_tokens: tokenLimit,
    },
    "grok-4-fast-non-reasoning": {
      input_cost_per_token: 0.0000002,
      output_cost_per_token: 0.0000008,
    },
  });
  const path = join(root, filename);
  writeFileSync(path, data);
  const stdout = collectStream();
  return runCli(["--model", model, "--timeout", "2s", ...flags, path], {
    env: { HOME: root, ...env },
    fetch: unexpectedFetch,
    stdout: stdout.stream,
    stderr: collectStream().stream,
  }).then(() => stdout.getText());
}

describe("local CLI files", () => {
  beforeEach(() => {
    mocks.streamSimple.mockClear();
    unexpectedFetch.mockClear();
    vi.spyOn(globalThis, "fetch").mockImplementation(unexpectedFetch);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    expect(unexpectedFetch).not.toHaveBeenCalled();
  });

  it.each([
    [gpt, "OPENAI_API_KEY", "Hello from text file."],
    ["xai/grok-4-fast-non-reasoning", "XAI_API_KEY", "Hello from xAI text file."],
  ])("inlines text in the %s prompt", async (model, key, firstLine) => {
    const text = firstLine + "\nSecond line.";
    const result = await runLocal("test.txt", text + "\n", model, { [key]: "test" }, [
      "--stream",
      "on",
      "--plain",
    ]);
    expect(result).toContain("OK");
    expect(mocks.streamSimple).toHaveBeenCalledOnce();
    expect(mocks.streamSimple.mock.calls[0][1].messages[0].content).toContain(text);
  });

  it.each([
    { flags: ["--stream", "on", "--plain"], text: "A".repeat(2000) },
    { flags: [], text: "hello ".repeat(50) },
  ])("rejects text beyond the model input limit with $flags", async ({ flags, text }) => {
    await expect(
      runLocal("test.txt", text, gpt, { OPENAI_API_KEY: "test" }, flags, 10),
    ).rejects.toThrow(/Input token count.*input limit/i);
    expect(mocks.streamSimple).not.toHaveBeenCalled();
  });

  it("rejects files above the 10 MB limit before tokenization", async () => {
    const bytes = Buffer.alloc(10 * 1024 * 1024 + 1, "a");
    await expect(
      runLocal(
        "huge.txt",
        bytes,
        gpt,
        { OPENAI_API_KEY: "test" },
        ["--stream", "on", "--plain"],
        10,
      ),
    ).rejects.toThrow(/Text file too large.*Limit is 10 MB/i);
    expect(mocks.streamSimple).not.toHaveBeenCalled();
  });

  it("explains how to handle ZIP archives before model selection", async () => {
    const header = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0, 0]);
    await expect(
      runLocal("archive.zip", header, "google/gemini-3-flash-preview", {}, []),
    ).rejects.toThrow(/Unsupported file type.*application\/zip[\s\S]*unzip/i);
    expect(mocks.streamSimple).not.toHaveBeenCalled();
  });
});
