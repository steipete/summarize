import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";

const createLinkPreviewClient = vi.hoisted(() => vi.fn());
const fetchYoutubeSourceMetrics = vi.hoisted(() => vi.fn());
const buildExtractCacheKey = vi.hoisted(() => vi.fn(() => "extract-key"));
const fetchLinkContentWithBirdTip = vi.hoisted(() => vi.fn());
const identifySpeakersInExtractedContent = vi.hoisted(() => vi.fn());
const rememberSpeakerMappings = vi.hoisted(() => vi.fn());

vi.mock("../src/content/index.js", () => ({
  createLinkPreviewClient,
}));

vi.mock("@steipete/summarize-core/content", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@steipete/summarize-core/content")>()),
  fetchYoutubeSourceMetrics,
}));

vi.mock("../src/cache.js", () => ({
  buildExtractCacheKey,
}));

vi.mock("../src/run/flows/url/extract.js", () => ({
  fetchLinkContentWithBirdTip,
}));

vi.mock("../src/speaker-identification/index.js", () => ({
  identifySpeakersInExtractedContent,
  rememberSpeakerMappings,
  SpeakerIdentificationError: class SpeakerIdentificationError extends Error {},
}));

import { createUrlExtractionSession } from "../src/run/flows/url/extraction-session.js";

function speakerSettings() {
  return {
    sourceKey: "youtube:abcdefghijk",
    profileName: "modern-wisdom",
    host: "Chris Williamson",
    knownSpeakers: ["Chris Williamson"],
    context: "Modern Wisdom podcast",
    model: "openai/gpt-5.5",
    minimumConfidence: 0.85,
    anchors: [],
    remembered: null,
    remember: false,
    explicit: true,
  };
}

function makeSession(ctx: ReturnType<typeof createCtx>, targetUrl?: string) {
  return createUrlExtractionSession({
    ctx: ctx as never,
    targetUrl,
    markdown: {
      convertHtmlToMarkdown: vi.fn(),
      effectiveMarkdownMode: "off",
      markdownRequested: false,
    },
    onProgress: null,
  });
}

function createCtx() {
  return {
    io: {
      env: {},
      envForRun: {},
      fetch: vi.fn(),
      stderr: process.stderr,
    },
    flags: {
      timeoutMs: 1_000,
      maxExtractCharacters: null,
      youtubeMode: "auto",
      videoMode: "auto",
      embeddedVideoMode: "auto",
      transcriptTimestamps: false,
      transcriptDiarization: null,
      speakerIdentification: null,
      firecrawlMode: "off",
      verbose: false,
      verboseColor: false,
      slides: null,
    },
    model: {
      apiStatus: {
        firecrawlApiKey: null,
        firecrawlConfigured: false,
        apifyToken: null,
        ytDlpPath: null,
        falApiKey: null,
        groqApiKey: null,
        assemblyaiApiKey: null,
        elevenlabsApiKey: null,
        openaiApiKey: null,
        googleApiKey: null,
        providerBaseUrls: { openai: null },
      },
      llmCalls: [],
    },
    cache: {
      mode: "default",
      ttlMs: 60_000,
      store: {
        transcriptCache: null,
        getJson: vi.fn(),
        setJson: vi.fn(),
      },
    },
    mediaCache: null,
  };
}

describe("createUrlExtractionSession", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createLinkPreviewClient.mockReturnValue({});
    fetchYoutubeSourceMetrics.mockResolvedValue(null);
    fetchLinkContentWithBirdTip.mockResolvedValue({
      content: "video transcript",
      title: null,
      description: null,
      url: "https://example.com/video.mp4",
      siteName: null,
      wordCount: 2,
      totalCharacters: 16,
      truncated: false,
      mediaDurationSeconds: null,
      video: null,
      isVideoOnly: false,
      transcriptSource: null,
      transcriptCharacters: null,
      transcriptWordCount: null,
      transcriptLines: null,
      transcriptMetadata: null,
      transcriptSegments: null,
      transcriptTimedText: null,
      transcriptionProvider: null,
      diagnostics: {
        strategy: "html",
        firecrawl: {
          attempted: false,
          used: false,
          cacheMode: "default",
          cacheStatus: "bypassed",
          notes: null,
        },
        markdown: {
          requested: false,
          used: false,
          provider: null,
          notes: null,
        },
        transcript: {
          cacheMode: "default",
          cacheStatus: "miss",
          textProvided: false,
          provider: null,
          attemptedProviders: [],
        },
      },
    });
    identifySpeakersInExtractedContent.mockImplementation(async ({ extracted }) => ({
      extracted,
      mappings: [],
      transcriptHash: null,
      usage: null,
      inferenceAttempted: false,
      warning: null,
      cacheable: true,
    }));
    rememberSpeakerMappings.mockResolvedValue(undefined);
  });

  it("refreshes Apple RSS extracts once after episode matching changed", async () => {
    const ctx = createCtx();
    const session = makeSession(ctx);
    const url = "https://podcasts.apple.com/us/podcast/show/id123?i=456";
    const metadata = { kind: "apple_itunes_rss_transcript" };
    ctx.cache.store.getJson.mockReturnValueOnce({
      url,
      content: "Wrong",
      transcriptMetadata: metadata,
    });
    await session.fetchWithCache(url);
    expect(fetchLinkContentWithBirdTip).toHaveBeenCalledOnce();
    for (const episodeMatch of ["guid", "title"]) {
      const cached = { url, content: "Correct", transcriptMetadata: { ...metadata, episodeMatch } };
      ctx.cache.store.getJson.mockReturnValueOnce(cached);
      await expect(session.fetchWithCache(url)).resolves.toBe(cached);
    }
    expect(fetchLinkContentWithBirdTip).toHaveBeenCalledOnce();
  });

  it("reselects legacy caption-only extracts but reuses the new selection", async () => {
    const ctx = createCtx();
    const session = makeSession(ctx);
    const url = "https://example.com/article";
    const cached = { url, content: "Transcript:\nClip", transcriptSource: "embedded" };
    ctx.cache.store.getJson.mockReturnValueOnce(cached);
    await session.fetchWithCache(url);
    expect(fetchLinkContentWithBirdTip).toHaveBeenCalledOnce();
    ctx.cache.store.getJson.mockReturnValueOnce({
      ...cached,
      diagnostics: { embeddedVideo: { source: "track", composition: "transcript" } },
    });
    expect((await session.fetchWithCache(url)).content).toBe(cached.content);
    expect(fetchLinkContentWithBirdTip).toHaveBeenCalledOnce();
  });

  it("forwards ElevenLabs transcription credentials", () => {
    const ctx = createCtx();
    ctx.model.apiStatus.elevenlabsApiKey = "elevenlabs-key";

    makeSession(ctx);

    expect(createLinkPreviewClient).toHaveBeenCalledWith(
      expect.objectContaining({
        transcription: expect.objectContaining({
          elevenlabsApiKey: "elevenlabs-key",
        }),
      }),
    );
  });

  it("allows guarded yt-dlp only for explicit Loom transcript requests", () => {
    const ctx = createCtx();
    ctx.io.urlFetch = vi.fn<typeof fetch>();
    ctx.flags.videoMode = "transcript";
    ctx.model.apiStatus.ytDlpPath = "/usr/bin/yt-dlp";

    makeSession(ctx, "https://www.loom.com/share/ef3224a48a084371bd6d766ee81f083f");

    expect(createLinkPreviewClient).toHaveBeenCalledWith(
      expect.objectContaining({ ytDlpPath: "/usr/bin/yt-dlp" }),
    );
  });

  it("keeps guarded yt-dlp disabled for Loom auto mode", () => {
    const ctx = createCtx();
    ctx.io.urlFetch = vi.fn<typeof fetch>();
    ctx.flags.videoMode = "auto";
    ctx.model.apiStatus.ytDlpPath = "/usr/bin/yt-dlp";

    makeSession(ctx, "https://www.loom.com/share/ef3224a48a084371bd6d766ee81f083f");

    expect(createLinkPreviewClient).toHaveBeenCalledWith(
      expect.objectContaining({ ytDlpPath: null }),
    );
  });

  it("keeps guarded yt-dlp disabled for Bilibili transcript requests", () => {
    const ctx = createCtx();
    ctx.io.urlFetch = vi.fn() as unknown as typeof fetch;
    ctx.flags.videoMode = "transcript";
    ctx.model.apiStatus.ytDlpPath = "/usr/bin/yt-dlp";
    createUrlExtractionSession({
      ctx: ctx as never,
      targetUrl: "https://www.bilibili.com/video/BV1js411R7qA/",
      markdown: {
        convertHtmlToMarkdown: vi.fn(),
        effectiveMarkdownMode: "off",
        markdownRequested: false,
      },
      onProgress: null,
    });
    expect(createLinkPreviewClient).toHaveBeenCalledWith(
      expect.objectContaining({ ytDlpPath: null }),
    );
  });

  it("refreshes legacy Bilibili description-only extracts for explicit transcript requests", async () => {
    const ctx = createCtx();
    ctx.flags.videoMode = "transcript";
    ctx.cache.store.getJson.mockReturnValue({
      content: "Just a description",
      transcriptCharacters: null,
      transcriptMetadata: null,
    });
    const session = createUrlExtractionSession({
      ctx: ctx as never,
      markdown: {
        convertHtmlToMarkdown: vi.fn(),
        effectiveMarkdownMode: "off",
        markdownRequested: false,
      },
      onProgress: null,
    });
    const result = await session.fetchWithCache("https://www.bilibili.com/video/BV1js411R7qA/");
    expect(result.content).toBe("video transcript");
    expect(fetchLinkContentWithBirdTip).toHaveBeenCalledTimes(1);
  });

  it("keeps remember-speakers out of earlier identity cache entries", async () => {
    const ctx = createCtx();
    ctx.flags.speakerIdentification = {
      ...speakerSettings(),
      anchors: [{ atMs: 0, name: "Chris Williamson" }],
      remember: true,
    };
    Object.assign(ctx.flags, { configPath: "/tmp/summarize-config.json" });
    ctx.model.apiStatus.openaiApiKey = "openai-key";
    identifySpeakersInExtractedContent.mockImplementationOnce(async ({ extracted }) => ({
      extracted,
      mappings: [
        {
          speaker: "Speaker 1",
          name: "Chris Williamson",
          confidence: 1,
          source: "anchor",
        },
      ],
      transcriptHash: "a".repeat(64),
      usage: null,
      inferenceAttempted: false,
      warning: null,
      cacheable: true,
    }));

    const session = makeSession(ctx);
    await session.fetchWithCache("https://www.youtube.com/watch?v=abcdefghijk");

    expect(ctx.cache.store.getJson).not.toHaveBeenCalled();
    expect(buildExtractCacheKey).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({
          speakerIdentification: expect.objectContaining({ remember: true }),
        }),
      }),
    );
    expect(rememberSpeakerMappings).toHaveBeenCalledWith(
      expect.objectContaining({
        configPath: "/tmp/summarize-config.json",
        transcriptHash: "a".repeat(64),
      }),
    );
  });

  it("does not hide diarization failures when speaker identification is enabled", async () => {
    const ctx = createCtx();
    ctx.flags.speakerIdentification = speakerSettings();
    fetchLinkContentWithBirdTip.mockRejectedValueOnce(
      new Error("ElevenLabs transcription failed (401): invalid API key"),
    );

    const session = makeSession(ctx);

    await expect(
      session.fetchWithCache("https://www.youtube.com/watch?v=abcdefghijk"),
    ).rejects.toThrow(/ElevenLabs transcription failed/);
  });

  it("reports speaker persistence errors without caching or falling back to URL mode", async () => {
    const ctx = createCtx();
    Object.assign(ctx.flags, {
      speakerIdentification: { ...speakerSettings(), remember: true },
      configPath: "config.json",
    });
    identifySpeakersInExtractedContent.mockImplementationOnce(async ({ extracted }) => ({
      extracted,
      transcriptHash: "a".repeat(64),
      mappings: [],
      cacheable: true,
    }));
    rememberSpeakerMappings.mockRejectedValueOnce(new Error("read-only config"));
    await expect(
      makeSession(ctx).fetchWithCache("https://www.youtube.com/watch?v=abcdefghijk"),
    ).rejects.toThrow("Failed to remember speaker mappings: read-only config");
    expect(ctx.cache.store.setJson).not.toHaveBeenCalled();
  });

  it("records speaker-identification calls without usage metadata", async () => {
    const ctx = createCtx();
    ctx.flags.speakerIdentification = speakerSettings();
    identifySpeakersInExtractedContent.mockImplementationOnce(async ({ extracted }) => ({
      extracted,
      mappings: [],
      transcriptHash: "a".repeat(64),
      usage: null,
      inferenceAttempted: true,
      warning: null,
      cacheable: true,
    }));

    const session = makeSession(ctx);
    await session.fetchWithCache("https://www.youtube.com/watch?v=abcdefghijk");

    expect(ctx.model.llmCalls).toEqual([
      {
        provider: "openai",
        model: "openai/gpt-5.5",
        usage: null,
        purpose: "speaker-identification",
      },
    ]);
  });

  it("bypasses extract-cache reuse for local file URLs and forwards file mtime", async () => {
    const filePath = path.join(tmpdir(), `summarize-local-slides-${Date.now().toString()}.webm`);
    await fs.writeFile(filePath, "video");

    try {
      const ctx = createCtx();
      const session = makeSession(ctx);

      await session.fetchWithCache(pathToFileURL(filePath).href);

      expect(buildExtractCacheKey).not.toHaveBeenCalled();
      expect(ctx.cache.store.getJson).not.toHaveBeenCalled();
      expect(ctx.cache.store.setJson).not.toHaveBeenCalled();
      expect(fetchLinkContentWithBirdTip).toHaveBeenCalledTimes(1);
      expect(fetchLinkContentWithBirdTip.mock.calls[0]?.[0]?.options.fileMtime).toBeGreaterThan(0);
      expect(fetchLinkContentWithBirdTip.mock.calls[0]?.[0]?.options.mediaTranscript).toBe("auto");
    } finally {
      await fs.rm(filePath, { force: true });
    }
  });

  it("prefers transcript extraction for local slide videos", async () => {
    const filePath = path.join(tmpdir(), `summarize-local-slides-${Date.now().toString()}.webm`);
    await fs.writeFile(filePath, "video");

    try {
      const ctx = createCtx();
      ctx.flags.slides = {
        enabled: true,
        ocr: false,
        outputDir: "/tmp/slides",
        sceneThreshold: 0.12,
        autoTuneThreshold: true,
        maxSlides: 6,
        minDurationSeconds: 2,
      };
      const session = makeSession(ctx);

      await session.fetchWithCache(pathToFileURL(filePath).href);

      expect(fetchLinkContentWithBirdTip.mock.calls[0]?.[0]?.options.mediaTranscript).toBe(
        "prefer",
      );
      expect(fetchLinkContentWithBirdTip.mock.calls[0]?.[0]?.options.transcriptTimestamps).toBe(
        false,
      );
    } finally {
      await fs.rm(filePath, { force: true });
    }
  });

  it("prefers transcript extraction for direct video URLs when slides are enabled", async () => {
    const ctx = createCtx();
    ctx.flags.slides = {
      enabled: true,
      ocr: false,
      outputDir: "/tmp/slides",
      sceneThreshold: 0.12,
      autoTuneThreshold: true,
      maxSlides: 6,
      minDurationSeconds: 2,
    };
    const session = makeSession(ctx);

    await session.fetchWithCache("https://cdn.example.com/video.mp4");

    expect(fetchLinkContentWithBirdTip.mock.calls[0]?.[0]?.options.mediaTranscript).toBe("prefer");
  });

  it("disables yt-dlp media fetches when daemon URL fetch guarding is active", () => {
    const ctx = createCtx();
    const guardedFetch = vi.fn();
    (ctx.io as typeof ctx.io & { urlFetch: typeof fetch }).urlFetch =
      guardedFetch as unknown as typeof fetch;
    ctx.model.apiStatus.ytDlpPath = "/usr/bin/yt-dlp";

    makeSession(ctx);

    expect(createLinkPreviewClient).toHaveBeenCalledWith(
      expect.objectContaining({
        fetch: guardedFetch,
        ytDlpPath: null,
      }),
    );
  });

  it("includes asset-like html error mode in extract cache keys", async () => {
    const ctx = createCtx();
    (ctx.flags as { throwOnAssetLikeHtmlError?: boolean }).throwOnAssetLikeHtmlError = true;
    const session = makeSession(ctx);

    await session.fetchWithCache("https://example.com/download");

    expect(buildExtractCacheKey).toHaveBeenCalledWith({
      url: "https://example.com/download",
      options: expect.objectContaining({
        throwOnAssetLikeHtmlError: true,
      }),
    });
  });

  it("refreshes legacy YouTube extract cache entries without source metrics", async () => {
    fetchYoutubeSourceMetrics.mockResolvedValueOnce({
      platform: "youtube",
      videoId: "abcdefghijk",
      viewCount: 19_335,
      observedAt: "2026-06-11T19:00:00.000Z",
    });
    const ctx = createCtx();
    ctx.cache.store.getJson.mockReturnValue({ content: "cached transcript" });
    const session = makeSession(ctx);

    await session.fetchWithCache("https://www.youtube.com/watch?v=abcdefghijk");

    expect(fetchLinkContentWithBirdTip).not.toHaveBeenCalled();
    expect(fetchYoutubeSourceMetrics).toHaveBeenCalled();
    expect(ctx.cache.store.setJson).toHaveBeenCalledWith(
      "extract",
      "extract-key:source-metrics",
      expect.objectContaining({ viewCount: 19_335 }),
      ctx.cache.ttlMs,
    );
    expect(ctx.cache.store.setJson).toHaveBeenCalledWith(
      "extract",
      "extract-key:source-metrics-fresh",
      { attempted: true },
      3_600_000,
    );
  });

  it("keeps a legacy cached transcript when source metric refresh fails", async () => {
    const cached = {
      content: "cached transcript",
      video: { kind: "youtube", url: "https://www.youtube.com/watch?v=abcdefghijk" },
    };
    const ctx = createCtx();
    ctx.cache.store.getJson.mockReturnValue(cached);
    const session = makeSession(ctx);

    await expect(
      session.fetchWithCache("https://www.youtube.com/watch?v=abcdefghijk"),
    ).resolves.toBe(cached);
    expect(ctx.cache.store.setJson).toHaveBeenCalledWith(
      "extract",
      "extract-key:source-metrics-fresh",
      { attempted: true },
      300_000,
    );
  });

  it("attaches refreshed metrics without replacing the cached transcript", async () => {
    const fresh = await fetchLinkContentWithBirdTip();
    const cached = {
      ...fresh,
      content: "cached transcript",
      transcriptSource: "captionTracks",
      sourceMetrics: null,
      video: { kind: "youtube", url: "https://www.youtube.com/watch?v=abcdefghijk" },
    };
    fetchYoutubeSourceMetrics.mockResolvedValueOnce({
      platform: "youtube",
      videoId: "abcdefghijk",
      viewCount: 20,
      observedAt: "2026-06-11T20:00:00.000Z",
    });
    const ctx = createCtx();
    ctx.cache.store.getJson.mockReturnValue(cached);
    const session = makeSession(ctx);

    const result = await session.fetchWithCache("https://www.youtube.com/watch?v=abcdefghijk");

    expect(result.content).toBe("cached transcript");
    expect(result.transcriptSource).toBe("captionTracks");
    expect(result.sourceMetrics?.viewCount).toBe(20);
  });

  it("uses a matching identified-speaker cache entry when metric refresh fails", async () => {
    const cached = {
      content: "Chris Williamson: cached transcript",
      transcriptSource: "captionTracks",
      video: { kind: "youtube", url: "https://www.youtube.com/watch?v=abcdefghijk" },
    };
    const ctx = createCtx();
    ctx.flags.speakerIdentification = speakerSettings();
    ctx.cache.store.getJson.mockReturnValue(cached);
    const session = makeSession(ctx);

    await expect(
      session.fetchWithCache("https://www.youtube.com/watch?v=abcdefghijk"),
    ).resolves.toBe(cached);
  });

  it("does not refresh legacy cache entries for YouTube pages without a video", async () => {
    const cached = { content: "channel page", video: null };
    const ctx = createCtx();
    ctx.cache.store.getJson.mockReturnValue(cached);
    const session = makeSession(ctx);

    await expect(session.fetchWithCache("https://www.youtube.com/@example")).resolves.toBe(cached);
    expect(fetchLinkContentWithBirdTip).not.toHaveBeenCalled();
  });

  it("does not migrate metrics for generic articles with incidental YouTube embeds", async () => {
    const cached = {
      content: "article",
      transcriptSource: "html",
      sourceMetrics: null,
      video: { kind: "youtube", url: "https://www.youtube.com/watch?v=abcdefghijk" },
    };
    const ctx = createCtx();
    ctx.cache.store.getJson.mockReturnValue(cached);
    const session = makeSession(ctx);

    await expect(session.fetchWithCache("https://example.com/article")).resolves.toBe(cached);
    expect(fetchLinkContentWithBirdTip).not.toHaveBeenCalled();
  });

  it("keeps processed extracts cached while source metrics refresh separately", async () => {
    const fresh = await fetchLinkContentWithBirdTip();
    fetchLinkContentWithBirdTip.mockClear();
    fetchLinkContentWithBirdTip.mockResolvedValueOnce({
      ...fresh,
      sourceMetrics: {
        platform: "youtube",
        videoId: "abcdefghijk",
        viewCount: 19_335,
        observedAt: "2026-06-11T19:00:00.000Z",
      },
    });
    const ctx = createCtx();
    ctx.cache.ttlMs = 2 * 60 * 60 * 1_000;
    const session = makeSession(ctx);

    await session.fetchWithCache("https://www.youtube.com/watch?v=abcdefghijk");

    expect(ctx.cache.store.setJson).toHaveBeenCalledWith(
      "extract",
      "extract-key",
      expect.objectContaining({
        sourceMetrics: expect.objectContaining({ viewCount: 19_335 }),
      }),
      2 * 60 * 60 * 1_000,
    );
  });

  it("surfaces podcast extraction errors instead of falling back to empty URL-only content", async () => {
    const ctx = createCtx();
    const session = makeSession(ctx);
    fetchLinkContentWithBirdTip.mockRejectedValueOnce(new Error("transcript failed"));

    await expect(session.fetchWithCache("https://open.spotify.com/episode/abc")).rejects.toThrow(
      /transcript failed/,
    );
  });
});
