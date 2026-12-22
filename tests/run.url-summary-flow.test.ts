import { describe, expect, it, vi } from "vitest";
import { toUrlSummaryPresentationResolution } from "../src/application/url-result.js";
import type { CacheStore } from "../src/cache.js";
import type { ExtractedLinkContent } from "../src/content/index.js";
import { resolveUrlSummaryExecution } from "../src/engine/web-summary.js";
import {
  executeExtractedUrlSummary,
  presentExtractedUrlSummary,
} from "../src/run/flows/url/summary.js";
import { createTestSummarizeUrlFlowContext } from "./helpers/application-summarize.js";
import { captureStream as collectStream } from "./helpers/streams.js";

const extracted: ExtractedLinkContent = {
  url: "https://www.youtube.com/watch?v=9pUWFJgBc5Q",
  title: "After Babylon 5",
  description: null,
  siteName: "YouTube",
  content: "Transcript:\n[0:00] hello",
  truncated: false,
  totalCharacters: 100,
  wordCount: 20,
  transcriptCharacters: 80,
  transcriptLines: 2,
  transcriptWordCount: 18,
  transcriptSource: "captionTracks",
  transcriptionProvider: null,
  transcriptMetadata: null,
  transcriptSegments: [
    { startMs: 0, endMs: 4_000, text: "hello" },
    { startMs: 772_000, endMs: 775_000, text: "final line" },
  ],
  transcriptTimedText: "[0:00] hello\n[12:54] midpoint\n[19:32] final line",
  mediaDurationSeconds: 1173,
  video: { kind: "youtube", url: "https://www.youtube.com/watch?v=9pUWFJgBc5Q" },
  isVideoOnly: false,
  diagnostics: {
    strategy: "html",
    firecrawl: { attempted: false, used: false, cacheMode: "bypass", cacheStatus: "unknown" },
    markdown: { requested: false, used: false, provider: null },
    transcript: {
      cacheMode: "bypass",
      cacheStatus: "unknown",
      textProvided: true,
      provider: "captionTracks",
      attemptedProviders: ["captionTracks"],
    },
  },
};

function summaryContext(modelOverride: string, store: CacheStore | null = null) {
  return createTestSummarizeUrlFlowContext({
    env: { OPENAI_API_KEY: "key", OLLAMA_BASE_URL: "http://ollama-box:11434/v1", PATH: "" },
    fetchImpl: vi.fn(),
    cache: {
      mode: store ? "default" : "bypass",
      store,
      ttlMs: 60_000,
      maxBytes: 1_000_000,
      path: null,
    },
    modelOverride,
    promptOverride: null,
    lengthRaw: "medium",
    languageRaw: null,
    maxExtractCharacters: null,
    runStartedAtMs: Date.now(),
    stdoutSink: { writeChunk: vi.fn() },
  });
}

describe("extracted URL summary timestamp guard", () => {
  it("disables streaming and strips impossible key moments before output and cache", async () => {
    const stdout = collectStream();
    const stderr = collectStream();
    const writes: string[] = [];
    const cacheStore: CacheStore = {
      getText: () => null,
      getJson: () => null,
      setText: (_kind, _key, value) => {
        writes.push(value);
      },
      setJson: vi.fn(),
      clear: () => {},
      close: () => {},
      transcriptCache: {
        get: () => null,
        set: () => {},
      },
    };

    const ctx = summaryContext("openai/gpt-5.2", cacheStore);
    ctx.io.stdout = stdout.stream;
    ctx.io.stderr = stderr.stream;
    ctx.flags.json = true;
    ctx.flags.streamMode = "on";
    ctx.flags.transcriptTimestamps = true;
    ctx.flags.shouldComputeReport = false;
    const attempt = vi.spyOn(ctx.model.summaryEngine, "runSummaryAttempt").mockResolvedValue({
      summary:
        "Summary paragraph.\n\nKey moments\n[00:00] Setup\n[12:54] Midpoint\n[33:10] Impossible ending",
      summaryEmitted: false,
      modelMeta: { provider: "openai", canonical: "openai/gpt-5.2" },
      maxOutputTokensForCall: null,
    });

    const resolution = await executeExtractedUrlSummary({
      ctx,
      url: extracted.url,
      extracted,
      prompt: "Prompt",
      onModelChosen: null,
    });
    await presentExtractedUrlSummary({
      ctx,
      url: extracted.url,
      extracted,
      extractionUi: {
        contentSizeLabel: "1 KB",
        viaSourceLabel: "",
        footerParts: [],
        finishSourceLabel: "YouTube",
      },
      prompt: "Prompt",
      effectiveMarkdownMode: "off",
      transcriptionCostLabel: null,
      resolution: toUrlSummaryPresentationResolution(resolution),
    });

    const payload = JSON.parse(stdout.getText()) as { summary: string };
    expect(attempt).toHaveBeenCalledWith(expect.objectContaining({ allowStreaming: false }));
    expect(payload.summary).toContain("[12:54] Midpoint");
    expect(payload.summary).not.toContain("[33:10]");
    expect(writes[0]).toContain("[12:54] Midpoint");
    expect(writes[0]).not.toContain("[33:10]");
    expect(stderr.getText()).toBe("");
  });

  it.each([
    {
      name: "with slides",
      slides: { slides: [{ index: 1, timestamp: 0, imagePath: "1.png" }] },
      content: extracted,
    },
    {
      name: "without timestamps",
      slides: null,
      content: {
        ...extracted,
        transcriptSegments: null,
        transcriptTimedText: null,
        mediaDurationSeconds: null,
      },
    },
  ])("allows streaming $name", async ({ slides, content }) => {
    const ctx = summaryContext("openai/gpt-5.2");
    const attempt = vi.spyOn(ctx.model.summaryEngine, "runSummaryAttempt").mockResolvedValue({
      summary: "Summary paragraph.",
      summaryEmitted: false,
      modelMeta: { provider: "openai", canonical: "openai/gpt-5.2" },
      maxOutputTokensForCall: null,
    });
    await resolveUrlSummaryExecution({
      ctx,
      url: extracted.url,
      extracted: content,
      slides,
      prompt: "Prompt",
    });
    expect(attempt).toHaveBeenCalledWith(expect.objectContaining({ allowStreaming: true }));
  });

  it("passes custom Ollama base URL for fixed URL summary attempts", async () => {
    const ctx = summaryContext("ollama/qwen3:0.6b");
    const attempt = vi.spyOn(ctx.model.summaryEngine, "runSummaryAttempt").mockResolvedValue({
      summary: "Summary paragraph.",
      summaryEmitted: false,
      modelMeta: { provider: "ollama", canonical: "ollama/qwen3:0.6b" },
      maxOutputTokensForCall: null,
    });
    const result = await resolveUrlSummaryExecution({
      ctx,
      url: extracted.url,
      extracted,
      prompt: "Prompt",
      onModelChosen: null,
    });

    expect(result.kind).toBe("summary");
    expect(attempt.mock.calls[0][0].attempt).toMatchObject({
      userModelId: "ollama/qwen3:0.6b",
      openaiBaseUrlOverride: "http://ollama-box:11434/v1",
      forceChatCompletions: true,
    });
  });
});
