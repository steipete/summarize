import { describe, expect, it } from "vitest";
import { normalizeTranscriptText } from "../packages/core/src/content/transcript/normalize.js";

describe("transcript normalization", () => {
  it("normalizes whitespace and NBSP in transcript text", () => {
    const input = `\u00A0Hello\t \tworld \n\n  next   line \n\n\n end `;
    expect(normalizeTranscriptText(input)).toBe("Hello world\nnext line\nend");
  });

  it("preserves non-whitespace characters and handles blank captions", () => {
    expect(normalizeTranscriptText("   \n\r\t")).toBe("");
    expect(normalizeTranscriptText("A\u200BB \r\n C")).toBe("A\u200BB\nC");
  });
});
