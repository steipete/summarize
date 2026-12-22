import { describe, expect, it, vi } from "vitest";
import { convertToMarkdownWithMarkitdown, type ExecFileFn } from "../src/markitdown.js";

function execFileOk(expectCmd: string, stdoutText: string) {
  return vi.fn((file, _args, _opts, cb) => {
    expect(file).toBe(expectCmd);
    cb(null, stdoutText, "");
  }) as unknown as ExecFileFn;
}

describe("markitdown", () => {
  it.each([
    [null, "application/pdf", ".pdf"],
    ["My File.docx", null, ".docx"],
    ["page", "text/html", ".html"],
    ["blob", "application/octet-stream", ".bin"],
  ])(
    "chooses the input extension for %s and %s",
    async (filenameHint, mediaTypeHint, extension) => {
      const execFileImpl = vi.fn((file, args, _opts, cb) => {
        expect(file).toBe("uvx");
        expect(args.slice(0, 3)).toEqual(["--from", "markitdown[all]", "markitdown"]);
        expect(args[3].endsWith(extension)).toBe(true);
        cb(null, Buffer.from("  # ok\n"), Buffer.alloc(0));
      }) as unknown as ExecFileFn;
      await expect(
        convertToMarkdownWithMarkitdown({
          bytes: new Uint8Array([1, 2, 3]),
          filenameHint,
          mediaTypeHint,
          timeoutMs: 1000,
          env: {},
          execFileImpl,
        }),
      ).resolves.toEqual({ markdown: "# ok", usedOcr: false });
    },
  );

  it("throws when markitdown returns empty output", async () => {
    const execFileMock = execFileOk("uvx", "   \n");
    await expect(
      convertToMarkdownWithMarkitdown({
        bytes: new Uint8Array([1, 2, 3]),
        filenameHint: "x.pdf",
        mediaTypeHint: "application/pdf",
        uvxCommand: null,
        timeoutMs: 1000,
        env: {},
        execFileImpl: execFileMock,
      }),
    ).rejects.toThrow(/returned empty output/i);
  });

  it("includes stderr text when the subprocess fails", async () => {
    const execFileMock = vi.fn((_file, _args, _opts, cb) => {
      const err = new Error("Command failed");
      cb(err, "", "boom\n");
    }) as unknown as ExecFileFn;

    await expect(
      convertToMarkdownWithMarkitdown({
        bytes: new Uint8Array([1, 2, 3]),
        filenameHint: "x.pdf",
        mediaTypeHint: "application/pdf",
        uvxCommand: null,
        timeoutMs: 1000,
        env: {},
        execFileImpl: execFileMock,
      }),
    ).rejects.toThrow(/boom/i);
  });

  it("converts stdout/stderr buffers to utf8 strings", async () => {
    const execFileMock = vi.fn((_file, _args, _opts, cb) => {
      cb(null, Buffer.from("# ok\n", "utf8"), Buffer.from("", "utf8"));
    }) as unknown as ExecFileFn;

    await expect(
      convertToMarkdownWithMarkitdown({
        bytes: new Uint8Array([1, 2, 3]),
        filenameHint: "x.pdf",
        mediaTypeHint: "application/pdf",
        uvxCommand: null,
        timeoutMs: 1000,
        env: {},
        execFileImpl: execFileMock,
      }),
    ).resolves.toMatchObject({ markdown: expect.stringContaining("# ok"), usedOcr: false });
  });

  it("keeps error message when stderr is empty (buffer)", async () => {
    const execFileMock = vi.fn((_file, _args, _opts, cb) => {
      const err = new Error("Command failed");
      cb(err, Buffer.from("", "utf8"), Buffer.from("   \n", "utf8"));
    }) as unknown as ExecFileFn;

    await expect(
      convertToMarkdownWithMarkitdown({
        bytes: new Uint8Array([1, 2, 3]),
        filenameHint: "x.pdf",
        mediaTypeHint: "application/pdf",
        uvxCommand: null,
        timeoutMs: 1000,
        env: {},
        execFileImpl: execFileMock,
      }),
    ).rejects.toThrow(/^Command failed$/);
  });

  it("triggers OCR fallback when markitdown returns page-headers-only output", async () => {
    let callCount = 0;
    const execFileMock = vi.fn(((file, _args, _opts, cb) => {
      callCount++;
      if (callCount === 1) {
        cb(null, "## Page 1\n\n## Page 2\n\n## Page 3\n", ""); // page headers only
      } else {
        cb(null, "# OCR result\n\nExtracted text.\n", "");
      }
    }) as unknown as ExecFileFn);

    await expect(
      convertToMarkdownWithMarkitdown({
        bytes: new Uint8Array([1, 2, 3]),
        filenameHint: "scan.pdf",
        mediaTypeHint: "application/pdf",
        uvxCommand: null,
        timeoutMs: 1000,
        env: { OPENAI_API_KEY: "test" },
        execFileImpl: execFileMock,
        ocrFallback: true,
      }),
    ).resolves.toMatchObject({
      markdown: expect.stringContaining("Extracted text."),
      usedOcr: true,
    });
    expect(callCount).toBe(2);
  });

  it("rejects OCR output that is still page-headers-only", async () => {
    let callCount = 0;
    const execFileMock = vi.fn(((_file, _args, _opts, cb) => {
      callCount++;
      cb(null, callCount === 1 ? "## Page 1\n" : "## Page 1\n\n## Page 2\n", "");
    }) as unknown as ExecFileFn);

    await expect(
      convertToMarkdownWithMarkitdown({
        bytes: new Uint8Array([1, 2, 3]),
        filenameHint: "scan.pdf",
        mediaTypeHint: "application/pdf",
        uvxCommand: null,
        timeoutMs: 1000,
        env: { OPENAI_API_KEY: "test" },
        execFileImpl: execFileMock,
        ocrFallback: true,
      }),
    ).rejects.toThrow(/returned empty output/i);
    expect(callCount).toBe(2);
  });

  it("does NOT trigger OCR when first call returns real text alongside page headers", async () => {
    const execFileMock = vi.fn(((_file, _args, _opts, cb) => {
      cb(null, "## Page 1\n\nActual content here.\n## Page 2\n\nMore content.\n", "");
    }) as unknown as ExecFileFn);

    await expect(
      convertToMarkdownWithMarkitdown({
        bytes: new Uint8Array([1, 2, 3]),
        filenameHint: "book.pdf",
        mediaTypeHint: "application/pdf",
        uvxCommand: null,
        timeoutMs: 1000,
        env: { OPENAI_API_KEY: "test" },
        execFileImpl: execFileMock,
        ocrFallback: true,
      }),
    ).resolves.toMatchObject({
      markdown: expect.stringContaining("Actual content here."),
      usedOcr: false,
    });
    expect(execFileMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["/usr/local/bin/uvx", "/usr/local/bin/uv"],
    ["uvx.exe", "uv.exe"],
    ["my-uvx-wrapper", "my-uvx-wrapper"],
  ])("runs OCR after %s with %s", async (uvxCommand, uv) => {
    const commands: string[] = [];
    const execFileImpl = vi.fn((file, _args, _opts, cb) => {
      commands.push(file);
      cb(null, commands.length === 1 ? "" : "# ocr\n", "");
    }) as unknown as ExecFileFn;
    await expect(
      convertToMarkdownWithMarkitdown({
        bytes: new Uint8Array([1, 2, 3]),
        filenameHint: "x.pdf",
        mediaTypeHint: "application/pdf",
        uvxCommand,
        timeoutMs: 1000,
        env: { OPENAI_API_KEY: "test" },
        execFileImpl,
        ocrFallback: true,
      }),
    ).resolves.toEqual({ markdown: "# ocr", usedOcr: true });
    expect(commands).toEqual([uvxCommand, uv]);
  });
});
