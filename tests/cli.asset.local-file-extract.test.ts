import type { ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecFileFn } from "../src/markitdown.js";
import { runCli } from "../src/run.js";
import { captureStream } from "./helpers/streams.js";

const mocks = vi.hoisted(() => ({
  streamSimple: vi.fn(),
  completeSimple: vi.fn(),
  getModel: vi.fn(() => {
    throw new Error("no model");
  }),
}));

vi.mock("@earendil-works/pi-ai/compat", () => ({
  streamSimple: mocks.streamSimple,
  completeSimple: mocks.completeSimple,
  getModel: mocks.getModel,
}));

const PDF_BYTES = Buffer.from("%PDF-1.7\n%âãÏÓ\n1 0 obj\n<<>>\nendobj\n", "utf8");

const unexpectedFetch = vi.fn(async () => {
  throw new Error("unexpected fetch — local extraction should not hit the network");
}) as unknown as typeof fetch;

function createMarkitdownMock(markdown: string) {
  return vi.fn(((_file, _args, _options, callback) => {
    callback(null, markdown, "");
    return { pid: 123 } as unknown as ChildProcess;
  }) as ExecFileFn);
}

function markitdownInputName(execFile: ReturnType<typeof createMarkitdownMock>): string {
  const args = execFile.mock.calls[0]?.[1] as string[] | undefined;
  return basename(args?.at(-1) ?? "");
}

describe("cli --extract with local files and stdin", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "summarize-extract-local-"));
    mocks.streamSimple.mockClear();
    mocks.completeSimple.mockClear();
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("prints local text files without markitdown or a model", async () => {
    const filePath = join(root, "notes.md");
    writeFileSync(filePath, "# Notes\n\nLocal text content.\n", "utf8");
    const execFile = createMarkitdownMock("unused");
    const stdout = captureStream();

    await runCli(["--extract", "--plain", filePath], {
      env: { HOME: root },
      fetch: unexpectedFetch,
      execFile,
      stdout: stdout.stream,
      stderr: captureStream().stream,
    });

    expect(stdout.getText()).toBe("# Notes\n\nLocal text content.\n");
    expect(execFile).not.toHaveBeenCalled();
    expect(mocks.streamSimple).not.toHaveBeenCalled();
    expect(mocks.completeSimple).not.toHaveBeenCalled();
  });

  it("converts local Office documents to Markdown with markitdown", async () => {
    const filePath = join(root, "report.docx");
    writeFileSync(filePath, Buffer.from("fake docx bytes"));
    const execFile = createMarkitdownMock("# Report\n\nConverted DOCX content.\n");
    const stdout = captureStream();

    await runCli(["--extract", "--plain", filePath], {
      env: { HOME: root, UVX_PATH: "uvx" },
      fetch: unexpectedFetch,
      execFile,
      stdout: stdout.stream,
      stderr: captureStream().stream,
    });

    expect(stdout.getText()).toContain("Converted DOCX content.");
    expect(execFile).toHaveBeenCalledTimes(1);
    expect(markitdownInputName(execFile)).toBe("report.docx");
    expect(mocks.streamSimple).not.toHaveBeenCalled();
  });

  it("preserves the existing local PDF JSON input shape", async () => {
    const filePath = join(root, "report.pdf");
    writeFileSync(filePath, PDF_BYTES);
    const stdout = captureStream();

    await runCli(["--extract", "--json", "--metrics", "off", filePath], {
      env: { HOME: root, UVX_PATH: "uvx" },
      fetch: unexpectedFetch,
      execFile: createMarkitdownMock("Extracted PDF content.\n"),
      stdout: stdout.stream,
      stderr: captureStream().stream,
    });

    const payload = JSON.parse(stdout.getText()) as {
      input: Record<string, unknown>;
      extracted: Record<string, unknown>;
      llm: unknown;
      summary: unknown;
    };
    expect(payload.input).toMatchObject({ kind: "asset-url", url: filePath, format: "markdown" });
    expect(payload.input).not.toHaveProperty("filePath");
    expect(payload.extracted).toMatchObject({
      kind: "asset",
      source: filePath,
      mediaType: "application/pdf",
      filename: "report.pdf",
      content: "Extracted PDF content.",
    });
    expect(payload.llm).toBeNull();
    expect(payload.summary).toBeNull();
  });

  it("extracts piped stdin text", async () => {
    const stdout = captureStream();

    await runCli(["--extract", "--plain", "-"], {
      env: { HOME: root },
      fetch: unexpectedFetch,
      stdin: Readable.from(["Piped text content."]),
      stdout: stdout.stream,
      stderr: captureStream().stream,
    });

    expect(stdout.getText()).toBe("Piped text content.\n");
    expect(mocks.streamSimple).not.toHaveBeenCalled();
  });

  it.each([false, true])("caps local text extraction (stdin=%s)", async (stdin) => {
    const filePath = join(root, "notes.md");
    const content = "First sentence stays. Second sentence is cut.";
    writeFileSync(filePath, content);
    const stdout = captureStream();

    await runCli(
      ["--extract", "--plain", "--max-extract-characters", "30", stdin ? "-" : filePath],
      {
        env: { HOME: root },
        fetch: unexpectedFetch,
        ...(stdin ? { stdin: Readable.from([content]) } : {}),
        stdout: stdout.stream,
        stderr: captureStream().stream,
      },
    );

    expect(stdout.getText()).toBe("First sentence stays.\n");
  });

  it("reports piped input as stdin in JSON output", async () => {
    const stdout = captureStream();

    await runCli(["--extract", "--json", "--metrics", "off", "-"], {
      env: { HOME: root },
      fetch: unexpectedFetch,
      stdin: Readable.from(["Piped text content."]),
      stdout: stdout.stream,
      stderr: captureStream().stream,
    });

    const payload = JSON.parse(stdout.getText()) as {
      input: Record<string, unknown>;
      extracted: Record<string, unknown>;
    };
    expect(payload.input).toMatchObject({ kind: "stdin", format: "markdown" });
    expect(payload.input).not.toHaveProperty("filePath");
    expect(payload.extracted).toMatchObject({
      kind: "asset",
      source: "-",
      mediaType: "text/plain",
      content: "Piped text content.",
    });
  });

  it("converts piped binary documents using the sniffed file type", async () => {
    const execFile = createMarkitdownMock("Piped PDF content.\n");
    const stdout = captureStream();

    await runCli(["--extract", "--plain", "-"], {
      env: { HOME: root, UVX_PATH: "uvx" },
      fetch: unexpectedFetch,
      execFile,
      stdin: Readable.from([PDF_BYTES]),
      stdout: stdout.stream,
      stderr: captureStream().stream,
    });

    expect(stdout.getText()).toContain("Piped PDF content.");
    expect(markitdownInputName(execFile)).toBe("input.pdf");
    expect(mocks.streamSimple).not.toHaveBeenCalled();
  });

  it("rejects local images that have no extractable text", async () => {
    const filePath = join(root, "photo.png");
    writeFileSync(
      filePath,
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
        "base64",
      ),
    );

    await expect(
      runCli(["--extract", "--plain", filePath], {
        env: { HOME: root },
        fetch: unexpectedFetch,
        stdout: captureStream().stream,
        stderr: captureStream().stream,
      }),
    ).rejects.toThrow("No extractable text found in photo.png (image/png).");
    expect(mocks.streamSimple).not.toHaveBeenCalled();
  });
});
