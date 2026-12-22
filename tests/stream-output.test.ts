import { Writable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { createProgressGate } from "../src/run/progress.js";
import { createStreamOutputGate } from "../src/run/stream-output.js";

function collectChunks() {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(chunk.toString());
      callback();
    },
  });
  return { stream, chunks };
}

describe("createStreamOutputGate", () => {
  it("reports output only after line mode flushes a complete line", () => {
    const stdout = collectChunks();
    const gate = createStreamOutputGate({
      stdout: stdout.stream,
      clearProgressForStdout: vi.fn(),
      restoreProgressAfterStdout: null,
      outputMode: "line",
      richTty: false,
    });

    expect(gate.handleChunk("buffered", "")).toBe(false);
    expect(gate.handleChunk("buffered\n", "buffered")).toBe(true);
    expect(stdout.chunks).toEqual(["buffered\n"]);
  });

  it("rewrites TTY delta output when cumulative chunks correct earlier text", () => {
    const stdout = collectChunks();
    const restore = vi.fn();
    const gate = createStreamOutputGate({
      stdout: stdout.stream,
      clearProgressForStdout: vi.fn(),
      restoreProgressAfterStdout: restore,
      outputMode: "delta",
      richTty: false,
      rewriteOnReplacement: true,
      restoreDuringStream: false,
    });

    gate.handleChunk("Hello world.", "");
    gate.handleChunk("Hello world!", "Hello world.");
    gate.finalize("Hello world!");

    expect(stdout.chunks).toEqual(["Hello world.", "\r\u001b[2KHello world!", "\n"]);
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it("preserves a paused progress restore while streaming delta chunks", () => {
    const stdout = collectChunks();
    const restore = vi.fn();
    const progress = createProgressGate();
    progress.setClearProgressBeforeStdout(() => restore);
    const gate = createStreamOutputGate({
      stdout: stdout.stream,
      clearProgressForStdout: progress.clearProgressForStdout,
      restoreProgressAfterStdout: null,
      outputMode: "delta",
      richTty: false,
      rewriteOnReplacement: false,
      restoreDuringStream: false,
    });

    gate.handleChunk("Hello", "");
    gate.handleChunk("Hello world", "Hello");
    gate.finalize("Hello world");
    progress.restoreProgressAfterStdout();

    expect(stdout.chunks).toEqual(["Hello", " world", "\n"]);
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["A\nB", 80, 2],
    ["abcde", 4, 2],
    ["あい", 4, 2],
    ["🇺🇸", 3, 1],
    ["✌🏽", 2, 2],
    ["✌", 2, 1],
    ["🏽", 2, 2],
    ["✓", 2, 1],
    ["🇺", 2, 1],
    ["ｶﾞ", 2, 2],
  ] as const)(
    "rewinds %s in %i columns before replaying the correction",
    (prefix, columns, lines) => {
      const stdout = collectChunks();
      const gate = createStreamOutputGate({
        stdout: Object.assign(stdout.stream, { columns }),
        clearProgressForStdout: vi.fn(),
        outputMode: "delta",
        richTty: false,
        rewriteOnReplacement: true,
        restoreDuringStream: false,
      });
      const before = prefix + ".";
      const after = prefix + "!";
      gate.handleChunk(before, "");
      gate.handleChunk(after, before);
      gate.finalize(after);
      const rewind = lines === 1 ? "\r\u001b[2K" : "\r\u001b[2K\u001b[1A\r\u001b[2K";
      expect(stdout.chunks).toEqual([before, rewind + after, "\n"]);
    },
  );

  it("suppresses unsafe rewrites after output has scrolled beyond the viewport", () => {
    const stdout = collectChunks();
    Object.assign(stdout.stream, { columns: 80, rows: 1 });
    const gate = createStreamOutputGate({
      stdout: stdout.stream,
      clearProgressForStdout: vi.fn(),
      restoreProgressAfterStdout: null,
      outputMode: "delta",
      richTty: false,
      rewriteOnReplacement: true,
      restoreDuringStream: false,
    });

    gate.handleChunk("A\nB.", "");
    gate.handleChunk("A\nB!", "A\nB.");
    gate.finalize("A\nB!");

    expect(stdout.chunks).toEqual(["A\nB.", "\nA\nB!\n"]);
  });
});
