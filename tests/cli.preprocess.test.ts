import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi, onTestFinished, beforeEach, afterEach } from "vitest";
import type { ExecFileFn } from "../src/markitdown.js";
import { runCli } from "../src/run.js";
import { makeAssistantMessage, makeTextDeltaStream } from "./helpers/pi-ai-mock.js";
import { captureStream as collectStream, discardStream as noopStream } from "./helpers/streams.js";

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

describe("cli preprocess / markitdown integration", () => {
  beforeEach(() => {
    mocks.streamSimple.mockClear();
    mocks.streamSimple.mockImplementation(() =>
      makeTextDeltaStream(
        ["OK\n"],
        makeAssistantMessage({ text: "OK\n", usage: { input: 1, output: 1, totalTokens: 2 } }),
      ),
    );
  });
  afterEach(() => vi.unstubAllEnvs());

  function pdfFixture() {
    const root = mkdtempSync(join(tmpdir(), "summarize-preprocess-"));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const pdfPath = join(root, "test.pdf");
    writeFileSync(pdfPath, "%PDF-1.7\n%âãÏÓ\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
    return pdfPath;
  }
  it("reports a failed PDF conversion for text-only models", async () => {
    const pdfPath = pdfFixture();

    const execFileMock = vi.fn((_file, _args, _opts, cb) => {
      cb(new Error("boom"), "", "");
    });

    const run = () =>
      runCli(
        ["--model", "xai/grok-4-fast-non-reasoning", "--timeout", "2s", "--stream", "on", pdfPath],
        {
          env: { XAI_API_KEY: "test", UVX_PATH: "uvx" },
          fetch: vi.fn<typeof fetch>().mockRejectedValue(new Error("unexpected fetch")),
          execFile: execFileMock as unknown as ExecFileFn,
          stdout: noopStream(),
          stderr: noopStream(),
        },
      );

    await expect(run()).rejects.toThrow(/Failed to preprocess application\/pdf/i);
    expect(mocks.streamSimple).toHaveBeenCalledTimes(0);
    expect(execFileMock).toHaveBeenCalledTimes(1);
  });

  it("preprocesses PDF to Markdown and inlines it into the prompt", async () => {
    const pdfPath = pdfFixture();

    const execFileMock = vi.fn((file, args, _opts, cb) => {
      expect(file).toBe("uvx");
      expect(args.slice(0, 3)).toEqual(["--from", "markitdown[all]", "markitdown"]);
      cb(null, "# Converted\n\nHello\n", "");
    });

    const stdout = collectStream();

    await runCli(
      [
        "--model",
        "xai/grok-4-fast-non-reasoning",
        "--format",
        "md",
        "--timeout",
        "2s",
        "--stream",
        "on",
        pdfPath,
      ],
      {
        env: { XAI_API_KEY: "test", UVX_PATH: "uvx" },
        fetch: vi.fn<typeof fetch>().mockRejectedValue(new Error("unexpected fetch")),
        execFile: execFileMock as unknown as ExecFileFn,
        stdout: stdout.stream,
        stderr: noopStream(),
      },
    );

    expect(execFileMock).toHaveBeenCalledTimes(1);
    expect(mocks.streamSimple).toHaveBeenCalledTimes(1);
    const context = mocks.streamSimple.mock.calls[0]?.[1] as {
      messages?: Array<{ content?: unknown }>;
    };
    expect(String(context.messages?.[0]?.content ?? "")).toContain("# Converted");
    expect(stdout.getText()).toContain("OK");
  });

  it("sends PDFs directly to Anthropic without markitdown when supported", async () => {
    const pdfPath = pdfFixture();

    const execFileMock = vi.fn((_file, _args, _opts, cb) => {
      cb(null, "# Converted\n\nShould not run\n", "");
    });

    const fetchMock = vi.fn<typeof fetch>(async () => {
      return new Response(
        JSON.stringify({
          content: [{ type: "text", text: "OK" }],
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const stdout = collectStream();

    await runCli(
      [
        "--model",
        "anthropic/claude-opus-4-5",
        "--timeout",
        "2s",
        "--stream",
        "on",
        "--plain",
        pdfPath,
      ],
      {
        env: { ANTHROPIC_API_KEY: "test", UVX_PATH: "uvx" },
        fetch: fetchMock,
        execFile: execFileMock as unknown as ExecFileFn,
        stdout: stdout.stream,
        stderr: noopStream(),
      },
    );

    expect(stdout.getText()).toContain("OK");
    expect(execFileMock).toHaveBeenCalledTimes(0);
    expect(mocks.streamSimple).toHaveBeenCalledTimes(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const options = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(String(options.body));
    expect(body.messages?.[0]?.content?.[0]?.type).toBe("document");
  });

  it("sends PDFs directly to OpenAI without markitdown when supported", async () => {
    vi.stubEnv("OPENAI_BASE_URL", "");

    const pdfPath = pdfFixture();

    const execFileMock = vi.fn((_file, _args, _opts, cb) => {
      cb(null, "# Converted\n\nShould not run\n", "");
    });

    const fetchMock = vi.fn<typeof fetch>(async () => {
      return new Response(
        JSON.stringify({
          output_text: "OK",
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const stdout = collectStream();

    await runCli(
      ["--model", "openai/gpt-5.2", "--timeout", "2s", "--stream", "on", "--plain", pdfPath],
      {
        env: { OPENAI_API_KEY: "test", UVX_PATH: "uvx" },
        fetch: fetchMock,
        execFile: execFileMock as unknown as ExecFileFn,
        stdout: stdout.stream,
        stderr: noopStream(),
      },
    );

    expect(stdout.getText()).toContain("OK");
    expect(execFileMock).toHaveBeenCalledTimes(0);
    expect(mocks.streamSimple).toHaveBeenCalledTimes(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const options = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(String(options.body));
    const target = fetchMock.mock.calls[0][0];
    expect(target instanceof Request ? target.url : String(target)).toMatch(
      /^https:\/\/api\.openai\.com\/v1\/responses/,
    );
    expect(body.input?.[0]?.content?.[0]?.type).toBe("input_file");
    expect(body.input?.[0]?.content?.[0]?.file_data).toMatch(/^data:application\/pdf;base64,/);
  });

  it("preprocesses PDFs for OpenAI models when OPENAI_BASE_URL is custom", async () => {
    const pdfPath = pdfFixture();

    const execFileMock = vi.fn((file, args, _opts, cb) => {
      expect(file).toBe("uvx");
      expect(args.slice(0, 3)).toEqual(["--from", "markitdown[all]", "markitdown"]);
      cb(null, "# Converted\n\nHello\n", "");
    });

    const fetchMock = vi.fn<typeof fetch>(async () => {
      throw new Error("unexpected fetch");
    });

    const stdout = collectStream();

    await runCli(
      ["--model", "openai/gpt-5.2", "--timeout", "2s", "--stream", "on", "--plain", pdfPath],
      {
        env: {
          OPENAI_API_KEY: "test",
          OPENAI_BASE_URL: "https://your-api-endpoint.com/v1",
          UVX_PATH: "uvx",
        },
        fetch: fetchMock,
        execFile: execFileMock as unknown as ExecFileFn,
        stdout: stdout.stream,
        stderr: noopStream(),
      },
    );

    expect(execFileMock).toHaveBeenCalledTimes(1);
    expect(mocks.streamSimple).toHaveBeenCalledTimes(1);
    const context = mocks.streamSimple.mock.calls[0]?.[1] as {
      messages?: Array<{ content?: unknown }>;
    };
    expect(String(context.messages?.[0]?.content ?? "")).toContain("# Converted");
    expect(stdout.getText()).toContain("OK");
    expect(fetchMock).toHaveBeenCalledTimes(0);
  });

  it("errors when --preprocess off is used for PDFs (no binary attachments)", async () => {
    const pdfPath = pdfFixture();

    const execFileMock = vi.fn((_file, _args, _opts, cb) => {
      cb(null, "# Converted\n\nAlways\n", "");
    });

    const run = () =>
      runCli(
        [
          "--model",
          "xai/grok-4-fast-non-reasoning",
          "--preprocess",
          "off",
          "--timeout",
          "2s",
          "--stream",
          "on",
          pdfPath,
        ],
        {
          env: { XAI_API_KEY: "test", UVX_PATH: "uvx" },
          fetch: vi.fn<typeof fetch>().mockRejectedValue(new Error("unexpected fetch")),
          execFile: execFileMock as unknown as ExecFileFn,
          stdout: noopStream(),
          stderr: noopStream(),
        },
      );

    await expect(run()).rejects.toThrow(/does not support attaching binary files/i);
    expect(execFileMock).toHaveBeenCalledTimes(0);
    expect(mocks.streamSimple).toHaveBeenCalledTimes(0);
  });
});
