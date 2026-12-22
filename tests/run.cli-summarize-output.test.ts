import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SummarizeResult } from "../src/application/summarize-contracts.js";
import type { UrlFlowContext } from "../src/run/flows/url/types.js";

const mocks = vi.hoisted(() => ({
  createSlidesTerminalOutput: vi.fn(),
  deriveExtractionUi: vi.fn(() => ({
    contentSizeLabel: "0 B",
    viaSourceLabel: "",
    footerParts: [],
    finishSourceLabel: null,
  })),
  outputExtractedUrl: vi.fn(),
  presentExtractedUrlSummary: vi.fn(),
}));

vi.mock("../src/run/flows/url/slides-output.js", () => ({
  createSlidesTerminalOutput: mocks.createSlidesTerminalOutput,
}));
vi.mock("../src/run/flows/url/extract.js", () => ({
  deriveExtractionUi: mocks.deriveExtractionUi,
}));
vi.mock("../src/run/flows/url/summary.js", () => ({
  outputExtractedUrl: mocks.outputExtractedUrl,
  presentExtractedUrlSummary: mocks.presentExtractedUrlSummary,
}));

import { presentCliSummarizeResult } from "../src/run/cli-summarize-output.js";

describe("CLI summarize output", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    {
      imagePath: "/tmp/slide.png",
      url: "file:///tmp/video.mp4",
      plain: true,
      enabled: true,
      json: false,
    },
    {
      imagePath: "",
      url: "https://example.com/video.mp4",
      plain: false,
      enabled: false,
      json: false,
    },
    {
      imagePath: "/tmp/slide.png",
      url: "https://example.com/video.mp4",
      plain: true,
      enabled: false,
      json: true,
    },
  ])(
    "only renders finalized slides outside JSON mode ($url, json=$json)",
    async ({ imagePath, url, plain, enabled, json }) => {
      const slidesOutput = enabled ? { renderFromText: vi.fn() } : null;
      mocks.createSlidesTerminalOutput.mockReturnValue(slidesOutput);
      const ctx = {
        io: {},
        flags: {
          json,
          plain,
          lengthArg: { kind: "preset", preset: "long" },
          slides: { enabled: true },
          slidesDebug: plain,
        },
        hooks: { clearProgressForStdout: vi.fn(), restoreProgressAfterStdout: null },
        model: { openaiWhisperUsdPerMinute: 0.006 },
      } as unknown as UrlFlowContext;
      const result = {
        kind: "extraction",
        input: { kind: "url", url, title: null, maxCharacters: null },
        extracted: {
          content: "Transcript",
          transcriptSource: "whisper",
          transcriptionProvider: "openai",
          mediaDurationSeconds: 60,
        },
        slides: { slides: [{ index: 1, timestamp: 0, imagePath }] },
        details: { kind: "url-extraction", prompt: "prompt", effectiveMarkdownMode: "off" },
      } as unknown as SummarizeResult;
      await presentCliSummarizeResult({ ctx, result });
      expect(mocks.createSlidesTerminalOutput).toHaveBeenCalledWith(
        expect.objectContaining({ slides: result.slides, enabled }),
      );
      expect(mocks.outputExtractedUrl).toHaveBeenCalledWith(
        expect.objectContaining({
          url,
          prompt: "prompt",
          effectiveMarkdownMode: "off",
          transcriptionCostLabel: "txcost=$0.0060",
          slides: result.slides,
          slidesOutput,
        }),
      );
    },
  );
});
