import { describe, expect, it } from "vitest";
import {
  buildFinishLineText,
  buildFinishLineVariants,
  writeFinishLine,
} from "../src/run/finish-line.js";

const baseReport = {
  llm: [{ promptTokens: 1, completionTokens: 1, totalTokens: 2, calls: 1 }],
  services: { firecrawl: { requests: 0 }, apify: { requests: 0 } },
};

describe("finish line elapsed label", () => {
  it("preserves model identifiers while translating the finish line", () => {
    let output = "";
    writeFinishLine({
      stderr: {
        write: (text: string) => {
          output += text;
        },
      } as NodeJS.WritableStream,
      elapsedMs: 1000,
      elapsedLabel: { key: "finish.cached", values: {} },
      label: { key: "slides", values: {} },
      model: "old",
      report: baseReport,
      costUsd: null,
      detailed: false,
      color: false,
      env: { SUMMARIZE_LOCALE: "tr" },
    });
    expect(output).toContain("old");
    expect(output).toContain("Slaytlar");
  });

  it("uses custom elapsed label when provided", () => {
    const text = buildFinishLineText({
      elapsedMs: 0,
      elapsedLabel: "Cached",
      label: "Example",
      model: "openrouter/xiaomi/mimo-v2-flash:free",
      report: baseReport,
      costUsd: null,
      detailed: false,
      extraParts: null,
    });

    expect(text.line.split(" · ")[0]).toBe("Cached");
  });

  it("keeps the compact line free of detailed service and length counts", () => {
    const { compact, detailed } = buildFinishLineVariants({
      elapsedMs: 0,
      elapsedLabel: "Cached",
      model: null,
      costUsd: null,
      report: {
        llm: [],
        services: { firecrawl: { requests: 1 }, apify: { requests: 2 } },
      },
      detailedExtraParts: [
        { kind: "length", key: "finish.inputLength", values: { chars: 6, words: 1 } },
        "cached transcript",
      ],
    });
    expect(compact).toEqual({ line: "Cached", details: null });
    expect(detailed.line).toBe("Cached");
    expect(detailed.details).toBe(
      "len input=6 chars (~1 word) | svc firecrawl=1 apify=2 | cached transcript",
    );
  });

  it("falls back to formatted time when elapsed label is blank", () => {
    const text = buildFinishLineText({
      elapsedMs: 1050,
      elapsedLabel: "   ",
      label: null,
      model: null,
      report: baseReport,
      costUsd: null,
      detailed: false,
      extraParts: null,
    });

    expect(text.line.startsWith("1.1s")).toBe(true);
  });
});
