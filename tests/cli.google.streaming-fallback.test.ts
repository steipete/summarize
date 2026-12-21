import type { ChildProcess } from "node:child_process";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecFileFn } from "../src/markitdown.js";
import { runCli } from "../src/run.js";
import { cliHomeWithPrices } from "./helpers/cli-home.js";
import { makeAssistantMessage, makeTextDeltaStream } from "./helpers/pi-ai-mock.js";
import { captureStream, discardStream } from "./helpers/streams.js";

const mocks = vi.hoisted(() => ({ completeSimple: vi.fn(), streamSimple: vi.fn() }));

vi.mock("@earendil-works/pi-ai/compat", () => ({
  ...mocks,
  getModel: () => {
    throw new Error("no model");
  },
}));

const model = "gemini-3-flash-preview";

function reply(text: string) {
  return makeAssistantMessage({ text, provider: "google", usage: { input: 10, output: 2 } });
}

const execFileMock = ((_file, _args, _options, callback) => {
  callback(null, "# converted\n\nhello\n", "");
  return { pid: 123 } as ChildProcess;
}) as ExecFileFn;

async function runStream() {
  const home = cliHomeWithPrices({
    [model]: { input_cost_per_token: 0.0000002, output_cost_per_token: 0.0000008 },
  });
  const stdout = captureStream();
  await runCli(
    ["--model", `google/${model}`, "--timeout", "2s", "--stream", "on", "https://example.com"],
    {
      env: { HOME: home, GOOGLE_GENERATIVE_AI_API_KEY: "test", UVX_PATH: "uvx" },
      fetch: async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.startsWith("https://generativelanguage.googleapis.com/v1beta/models?key=")) {
          expect(init?.method ?? "GET").toBe("GET");
          return Response.json({
            models: [{ name: `models/${model}`, supportedGenerationMethods: ["generateContent"] }],
          });
        }
        if (url !== "https://example.com") throw new Error(`unexpected fetch: ${url}`);
        return new Response("<html><body><h1>Example</h1></body></html>", {
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      },
      execFile: execFileMock,
      stdout: Object.assign(stdout.stream, { isTTY: true }),
      stderr: discardStream(),
    },
  );
  expect(mocks.streamSimple).toHaveBeenCalledTimes(1);
  return stdout.getText();
}

describe("cli google streaming fallback", () => {
  beforeEach(() => {
    mocks.completeSimple.mockReset().mockResolvedValue(reply("OK"));
    mocks.streamSimple.mockReset();
  });

  it("falls back to non-streaming when streaming times out", async () => {
    mocks.streamSimple.mockImplementationOnce(() => {
      throw new Error("LLM request timed out");
    });
    expect(await runStream()).toContain("OK");
    expect(mocks.completeSimple).toHaveBeenCalledTimes(1);
  });

  it("falls back to non-streaming when streamGenerateContent is rejected at runtime", async () => {
    const message = `models/${model} is not found for API version v1beta, or is not supported for generateContent. Call ListModels to see the list of available models and their supported methods.`;
    mocks.streamSimple.mockImplementationOnce(() => {
      throw Object.assign(new Error(message), {
        url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`,
        statusCode: 404,
        responseBody: JSON.stringify({ error: { code: 404, status: "NOT_FOUND", message } }),
      });
    });
    expect(await runStream()).toContain("OK");
    expect(mocks.completeSimple).toHaveBeenCalledTimes(1);
  });

  it("still streams when ListModels omits streamGenerateContent", async () => {
    mocks.streamSimple.mockImplementationOnce(() =>
      makeTextDeltaStream(["STREAMED"], reply("STREAMED")),
    );
    expect(await runStream()).toContain("STREAMED");
    expect(mocks.completeSimple).not.toHaveBeenCalled();
  });
});
