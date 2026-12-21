import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CacheStore } from "../src/cache.js";
import type { ExtractedLinkContent } from "../src/content/index.js";
import { executeMediaFile } from "../src/run/flows/asset/media.js";
import type { AssetSummaryContext } from "../src/run/flows/asset/types.js";
import { captureStream, discardStream } from "./helpers/streams.js";

const contentMocks = vi.hoisted(() => ({
  createLinkPreviewClient: vi.fn(),
  resolveTranscriptionAvailability: vi.fn(async () => ({ hasAnyProvider: true })),
}));

vi.mock("../src/content/index.js", () => ({
  ...contentMocks,
}));

const { createLinkPreviewClient } = contentMocks;

function makeContext(overrides: Partial<AssetSummaryContext>): AssetSummaryContext {
  return {
    env: { OPENAI_API_KEY: "test-key" },
    envForRun: { OPENAI_API_KEY: "test-key" },
    apiStatus: {
      xaiApiKey: null,
      apiKey: null,
      nvidiaApiKey: null,
      minimaxApiKey: null,
      openrouterApiKey: null,
      apifyToken: null,
      firecrawlConfigured: false,
      googleConfigured: false,
      anthropicConfigured: false,
      providerBaseUrls: { openai: null, anthropic: null, google: null, xai: null },
      zaiApiKey: null,
      zaiBaseUrl: "",
      nvidiaBaseUrl: "",
      minimaxBaseUrl: "",
      ollamaBaseUrl: "",
      falApiKey: null,
      groqApiKey: null,
      assemblyaiApiKey: null,
      elevenlabsApiKey: null,
      googleApiKey: null,
      openaiApiKey: "test-key",
    },
    trackedFetch: vi.fn(),
    cache: { mode: "default", store: null, ttlMs: 0, maxBytes: 0, path: null },
    summaryCacheBypass: false,
    mediaCache: null,
    timeoutMs: 1234,
    transcriptTimestamps: false,
    transcriptDiarization: null,
    forceSummary: false,
    stderr: discardStream(),
    verbose: false,
    verboseColor: false,
    ...overrides,
  } as AssetSummaryContext;
}

describe("executeMediaFile options", () => {
  const roots: string[] = [];
  function mediaPath(filename = "audio.mp3") {
    const root = mkdtempSync(join(tmpdir(), "summarize-media-options-"));
    roots.push(root);
    const path = join(root, filename);
    writeFileSync(path, Buffer.from([0xff, 0xfb, 0x10, 0x00]));
    return path;
  }
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
    createLinkPreviewClient.mockReset();
  });
  const audio = {
    kind: "file",
    mediaType: "audio/mpeg",
    filename: "audio.mp3",
    bytes: new Uint8Array(),
  } as const;
  it("returns extracted transcripts without presenting them", async () => {
    const audioPath = mediaPath();
    const extracted = {
      url: `file://${audioPath}`,
      title: "Audio",
      content: "Transcript text",
      diagnostics: { transcript: { provider: "openai" } },
    } as ExtractedLinkContent;
    createLinkPreviewClient.mockReturnValue({
      fetchLinkContent: vi.fn(async () => extracted),
    });
    const stdout = captureStream();
    const clearProgressForStdout = vi.fn();
    const ctx = makeContext({
      env: {
        OPENAI_API_KEY: "test-key",
        YT_DLP_PATH: "yt-dlp",
        SUMMARIZE_WHISPER_CPP_BINARY: "whisper-cli",
      },
      extractMode: true,
      stdout: stdout.stream,
      clearProgressForStdout,
    });

    const result = await executeMediaFile(ctx, {
      sourceKind: "file",
      sourceLabel: audioPath,
      attachment: audio,
    });

    expect(result).toEqual({
      kind: "extraction",
      extracted,
      extractionArgs: {
        sourceKind: "file",
        sourceLabel: audioPath,
        attachment: { kind: "file", mediaType: "audio/mpeg", filename: "audio.mp3" },
      },
    });
    expect(stdout.getText()).toBe("");
    expect(clearProgressForStdout).not.toHaveBeenCalled();
  });

  it.each([
    { sourceKind: "file" as const, extractMode: true, expected: 500 },
    { sourceKind: "asset-url" as const, extractMode: true, expected: 500 },
    { sourceKind: "file" as const, extractMode: false, expected: undefined },
  ])(
    "passes the extract character cap for $sourceKind media (extract=$extractMode)",
    async ({ sourceKind, extractMode, expected }) => {
      const fetchLinkContent = vi.fn().mockRejectedValue(new Error("boom"));
      createLinkPreviewClient.mockReturnValue({ fetchLinkContent });
      const ctx = makeContext({ extractMode, maxExtractCharacters: 500 });
      await expect(
        executeMediaFile(ctx, {
          sourceKind,
          sourceLabel: sourceKind === "file" ? mediaPath() : "https://example.com/audio.mp3",
          attachment: audio,
        }),
      ).rejects.toThrow(/Transcription failed/);
      expect(fetchLinkContent.mock.calls[0][1].maxCharacters).toBe(expected);
    },
  );

  it.each(["default", "bypass"] as const)("forwards timeouts and %s cache policy", async (mode) => {
    const fetchLinkContent = vi.fn().mockRejectedValue(new Error("boom"));
    createLinkPreviewClient.mockReturnValue({ fetchLinkContent });
    const transcriptCache = {};
    const ctx = makeContext({
      cache: { mode, store: { transcriptCache } as CacheStore, ttlMs: 0, maxBytes: 0, path: null },
      timeoutMs: 3456,
    });
    await expect(
      executeMediaFile(ctx, { sourceKind: "file", sourceLabel: mediaPath(), attachment: audio }),
    ).rejects.toThrow(/Transcription failed/);
    expect(createLinkPreviewClient.mock.calls[0][0].transcriptCache).toBe(
      mode === "default" ? transcriptCache : null,
    );
    expect(fetchLinkContent.mock.calls[0][1]).toMatchObject({ cacheMode: mode, timeoutMs: 3456 });
  });

  it("passes diarization, timestamps, and ElevenLabs credentials to media extraction", async () => {
    const fetchLinkContent = vi.fn().mockRejectedValue(new Error("boom"));
    createLinkPreviewClient.mockReturnValue({ fetchLinkContent });
    const env = { ELEVENLABS_API_KEY: "eleven-test" };
    const ctx = makeContext({
      env,
      envForRun: env,
      transcriptDiarization: "elevenlabs",
      transcriptTimestamps: true,
    });
    await expect(
      executeMediaFile(ctx, {
        sourceKind: "file",
        sourceLabel: mediaPath("interview.mp4"),
        attachment: { ...audio, mediaType: "video/mp4", filename: "interview.mp4" },
      }),
    ).rejects.toThrow(/Transcription failed/);
    expect(createLinkPreviewClient.mock.calls[0][0].transcription.elevenlabsApiKey).toBe(
      "eleven-test",
    );
    expect(fetchLinkContent.mock.calls[0][1]).toMatchObject({
      transcriptDiarization: "elevenlabs",
      transcriptTimestamps: true,
    });
  });
});
