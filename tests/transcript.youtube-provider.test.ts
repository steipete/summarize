import { beforeEach, describe, expect, it, vi } from "vitest";
import { stubMissingTranscriptionEnv } from "./helpers/transcription-env.js";

const api = vi.hoisted(() => ({
  extractYoutubeiTranscriptConfig: vi.fn(),
  fetchTranscriptFromTranscriptEndpoint: vi.fn(),
}));
const captions = vi.hoisted(() => ({
  fetchTranscriptFromCaptionTracks: vi.fn(),
  extractYoutubeDurationSeconds: vi.fn(),
  extractYoutubePlayerMetadata: vi.fn(),
  fetchYoutubePlayerMetadata: vi.fn(),
}));
const apify = vi.hoisted(() => ({
  fetchTranscriptWithApify: vi.fn(),
}));
const ytdlp = vi.hoisted(() => ({
  fetchTranscriptWithYtDlp: vi.fn(),
  fetchMediaMetadataWithYtDlp: vi.fn(),
}));
const nativeMedia = vi.hoisted(() => ({
  tryNativeYoutubeMediaTranscript: vi.fn(),
}));

vi.mock("../packages/core/src/content/transcript/providers/youtube/api.js", () => api);
vi.mock("../packages/core/src/content/transcript/providers/youtube/captions.js", () => captions);
vi.mock("../packages/core/src/content/transcript/providers/youtube/apify.js", () => apify);
vi.mock("../packages/core/src/content/transcript/providers/youtube/yt-dlp.js", () => ytdlp);
vi.mock(
  "../packages/core/src/content/transcript/providers/youtube/native-media.js",
  () => nativeMedia,
);

import { resolveTranscriptForLink } from "../packages/core/src/content/transcript/index.js";
import { fetchTranscript } from "../packages/core/src/content/transcript/providers/youtube.js";

const baseOptions = {
  fetch: vi.fn() as unknown as typeof fetch,
  timeoutMs: 2_000,
  apifyApiToken: null,
  youtubeTranscriptMode: "auto" as const,
  ytDlpPath: null,
  groqApiKey: null,
  geminiApiKey: null,
  falApiKey: null,
  openaiApiKey: null,
};

describe("YouTube transcript provider module", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stubMissingTranscriptionEnv();
    api.extractYoutubeiTranscriptConfig.mockReturnValue(null);
    api.fetchTranscriptFromTranscriptEndpoint.mockResolvedValue(null);
    captions.fetchTranscriptFromCaptionTracks.mockResolvedValue(null);
    captions.extractYoutubeDurationSeconds.mockReturnValue(null);
    captions.extractYoutubePlayerMetadata.mockReturnValue(null);
    captions.fetchYoutubePlayerMetadata.mockResolvedValue(null);
    apify.fetchTranscriptWithApify.mockResolvedValue(null);
    ytdlp.fetchTranscriptWithYtDlp.mockResolvedValue({
      text: null,
      provider: null,
      error: null,
      notes: [],
    });
    ytdlp.fetchMediaMetadataWithYtDlp.mockResolvedValue(null);
    nativeMedia.tryNativeYoutubeMediaTranscript.mockResolvedValue(null);
  });

  it("returns null when HTML is missing or video id cannot be resolved", async () => {
    expect(
      await fetchTranscript(
        { url: "https://www.youtube.com/watch?v=abcdefghijk", html: null, resourceKey: null },
        baseOptions,
      ),
    ).toEqual({ text: null, source: null, attemptedProviders: [] });

    expect(
      await fetchTranscript(
        { url: "https://www.youtube.com/watch", html: "<html></html>", resourceKey: null },
        baseOptions,
      ),
    ).toEqual({ text: null, source: null, attemptedProviders: [] });
  });

  it("uses yt-dlp mode even when HTML is unavailable", async () => {
    ytdlp.fetchTranscriptWithYtDlp.mockResolvedValue({
      text: "Audio transcript",
      provider: "openai",
      error: null,
      notes: [],
      segments: null,
    });

    const result = await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: null,
        resourceKey: null,
      },
      {
        ...baseOptions,
        youtubeTranscriptMode: "yt-dlp",
        ytDlpPath: "/usr/bin/yt-dlp",
        openaiApiKey: "OPENAI",
      },
    );

    expect(result.text).toBe("Audio transcript");
    expect(result.source).toBe("yt-dlp");
    expect(result.attemptedProviders).toEqual(["yt-dlp"]);
    expect(api.fetchTranscriptFromTranscriptEndpoint).not.toHaveBeenCalled();
    expect(captions.fetchTranscriptFromCaptionTracks).not.toHaveBeenCalled();
  });

  it("uses apify mode even when HTML is null (fixes #51)", async () => {
    apify.fetchTranscriptWithApify.mockResolvedValue("Hello from apify");

    const result = await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: null,
        resourceKey: null,
      },
      {
        ...baseOptions,
        apifyApiToken: "TOKEN",
        youtubeTranscriptMode: "apify",
      },
    );

    expect(result.text).toBe("Hello from apify");
    expect(result.source).toBe("apify");
    expect(result.attemptedProviders).toEqual(["apify"]);
    expect(api.extractYoutubeiTranscriptConfig).not.toHaveBeenCalled();
    expect(captions.fetchTranscriptFromCaptionTracks).not.toHaveBeenCalled();
    expect(ytdlp.fetchTranscriptWithYtDlp).not.toHaveBeenCalled();
  });

  it("returns unavailable when apify mode fails with null HTML", async () => {
    apify.fetchTranscriptWithApify.mockResolvedValue(null);

    const result = await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: null,
        resourceKey: null,
      },
      {
        ...baseOptions,
        apifyApiToken: "TOKEN",
        youtubeTranscriptMode: "apify",
      },
    );

    expect(result.text).toBeNull();
    expect(result.source).toBe("unavailable");
    expect(result.attemptedProviders).toEqual(["apify", "unavailable"]);
  });

  it("throws when apify mode used without token and HTML is null", async () => {
    await expect(
      fetchTranscript(
        {
          url: "https://www.youtube.com/watch?v=abcdefghijk",
          html: null,
          resourceKey: null,
        },
        {
          ...baseOptions,
          apifyApiToken: null,
          youtubeTranscriptMode: "apify",
        },
      ),
    ).rejects.toThrow(/Missing APIFY_API_TOKEN/i);
  });

  it("uses apify-only mode and skips web + yt-dlp", async () => {
    apify.fetchTranscriptWithApify.mockResolvedValue("Hello from apify");
    captions.extractYoutubeDurationSeconds.mockReturnValue(1872);

    const result = await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: "<html></html>",
        resourceKey: null,
      },
      {
        ...baseOptions,
        apifyApiToken: "TOKEN",
        youtubeTranscriptMode: "apify",
      },
    );

    expect(result.text).toBe("Hello from apify");
    expect(result.source).toBe("apify");
    expect(result.attemptedProviders).toEqual(["apify"]);
    expect(result.metadata).toEqual({ provider: "apify", durationSeconds: 1872 });
    expect(api.extractYoutubeiTranscriptConfig).not.toHaveBeenCalled();
    expect(captions.fetchTranscriptFromCaptionTracks).not.toHaveBeenCalled();
    expect(ytdlp.fetchTranscriptWithYtDlp).not.toHaveBeenCalled();
  });

  it("uses web-only mode and skips apify + yt-dlp", async () => {
    const result = await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: "<html></html>",
        resourceKey: null,
      },
      {
        ...baseOptions,
        apifyApiToken: "TOKEN",
        youtubeTranscriptMode: "web",
      },
    );

    expect(result.source).toBe("unavailable");
    expect(result.attemptedProviders).toEqual(["captionTracks", "unavailable"]);
    expect(apify.fetchTranscriptWithApify).not.toHaveBeenCalled();
    expect(ytdlp.fetchTranscriptWithYtDlp).not.toHaveBeenCalled();
  });

  it("attempts providers in order for auto mode", async () => {
    api.extractYoutubeiTranscriptConfig.mockReturnValue({
      apiKey: "KEY",
      context: {},
      params: "PARAMS",
    });

    const result = await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: "<html></html>",
        resourceKey: null,
      },
      {
        ...baseOptions,
        youtubeTranscriptMode: "auto",
        ytDlpPath: "/usr/bin/yt-dlp",
        openaiApiKey: "OPENAI",
      },
    );

    expect(result.attemptedProviders).toEqual([
      "youtubei",
      "captionTracks",
      "yt-dlp",
      "unavailable",
    ]);
  });

  it("skips yt-dlp in auto mode when credentials are missing", async () => {
    api.extractYoutubeiTranscriptConfig.mockReturnValue(null);

    const result = await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: "<html></html>",
        resourceKey: null,
      },
      {
        ...baseOptions,
        youtubeTranscriptMode: "auto",
      },
    );

    expect(result.attemptedProviders).toEqual(["captionTracks", "unavailable"]);
    expect(ytdlp.fetchTranscriptWithYtDlp).not.toHaveBeenCalled();
    expect(apify.fetchTranscriptWithApify).not.toHaveBeenCalled();
  });

  it("treats Gemini as a valid yt-dlp transcription credential in auto mode", async () => {
    api.extractYoutubeiTranscriptConfig.mockReturnValue(null);

    await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: "<html></html>",
        resourceKey: null,
      },
      {
        ...baseOptions,
        youtubeTranscriptMode: "auto",
        ytDlpPath: "/usr/bin/yt-dlp",
        geminiApiKey: "GEMINI",
      },
    );

    expect(ytdlp.fetchTranscriptWithYtDlp).toHaveBeenCalled();
  });

  it("tries yt-dlp before apify in auto mode (apify last resort)", async () => {
    api.extractYoutubeiTranscriptConfig.mockReturnValue(null);
    apify.fetchTranscriptWithApify.mockResolvedValue("Hello from apify");

    const result = await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: "<html></html>",
        resourceKey: null,
      },
      {
        ...baseOptions,
        apifyApiToken: "TOKEN",
        youtubeTranscriptMode: "auto",
        ytDlpPath: "/usr/bin/yt-dlp",
        openaiApiKey: "OPENAI",
      },
    );

    expect(result.source).toBe("apify");
    expect(result.attemptedProviders).toEqual(["captionTracks", "yt-dlp", "apify"]);
  });

  it("errors in yt-dlp mode when transcription keys are missing", async () => {
    await expect(
      fetchTranscript(
        {
          url: "https://www.youtube.com/watch?v=abcdefghijk",
          html: "<html></html>",
          resourceKey: null,
        },
        {
          ...baseOptions,
          youtubeTranscriptMode: "yt-dlp",
          ytDlpPath: "/usr/bin/yt-dlp",
          falApiKey: null,
          openaiApiKey: null,
        },
      ),
    ).rejects.toThrow(/Missing transcription provider for --youtube yt-dlp/i);
  });

  it("uses no-auto mode with skipAutoGenerated flag", async () => {
    captions.fetchTranscriptFromCaptionTracks.mockResolvedValue({
      text: "Creator caption",
      segments: null,
    });
    captions.extractYoutubeDurationSeconds.mockReturnValue(1872);

    const result = await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: "<html></html>",
        resourceKey: null,
      },
      {
        ...baseOptions,
        youtubeTranscriptMode: "no-auto",
      },
    );

    expect(result.text).toBe("Creator caption");
    expect(result.source).toBe("captionTracks");
    expect(result.metadata).toEqual({
      provider: "captionTracks",
      manualOnly: true,
      durationSeconds: 1872,
    });
    expect(captions.fetchTranscriptFromCaptionTracks).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ skipAutoGenerated: true }),
    );
    expect(api.extractYoutubeiTranscriptConfig).not.toHaveBeenCalled();
    expect(apify.fetchTranscriptWithApify).not.toHaveBeenCalled();
    expect(ytdlp.fetchTranscriptWithYtDlp).not.toHaveBeenCalled();
  });

  it("falls back to player duration when html lacks lengthSeconds", async () => {
    captions.fetchTranscriptFromCaptionTracks.mockResolvedValue({
      text: "Creator caption",
      segments: null,
    });
    captions.extractYoutubeDurationSeconds.mockReturnValue(null);
    captions.fetchYoutubePlayerMetadata.mockResolvedValue({
      durationSeconds: 2220,
      viewCount: 12_345,
    });

    const result = await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: "<html></html>",
        resourceKey: null,
      },
      {
        ...baseOptions,
        youtubeTranscriptMode: "no-auto",
      },
    );

    expect(result.metadata).toEqual(
      expect.objectContaining({
        provider: "captionTracks",
        manualOnly: true,
        durationSeconds: 2220,
        sourceMetrics: expect.objectContaining({
          platform: "youtube",
          videoId: "abcdefghijk",
          viewCount: 12_345,
          observedAt: expect.any(String),
        }),
      }),
    );
    expect(captions.fetchYoutubePlayerMetadata).toHaveBeenCalledWith(
      baseOptions.fetch,
      expect.objectContaining({ videoId: "abcdefghijk", timeoutMs: expect.any(Number) }),
    );
  });

  it("keeps the HTML duration fallback when player metadata lacks duration", async () => {
    captions.fetchTranscriptFromCaptionTracks.mockResolvedValue({
      text: "Creator caption",
      segments: null,
    });
    captions.extractYoutubePlayerMetadata.mockReturnValue({
      durationSeconds: null,
      viewCount: 19_335,
    });
    captions.extractYoutubeDurationSeconds.mockReturnValue(1_872);

    const result = await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: "<html></html>",
        resourceKey: null,
      },
      {
        ...baseOptions,
        youtubeTranscriptMode: "no-auto",
      },
    );

    expect(result.metadata).toEqual(
      expect.objectContaining({
        durationSeconds: 1_872,
        sourceMetrics: expect.objectContaining({
          videoId: "abcdefghijk",
          viewCount: 19_335,
        }),
      }),
    );
    expect(captions.fetchYoutubePlayerMetadata).not.toHaveBeenCalled();
  });

  it("uses yt-dlp duration when player duration is unavailable", async () => {
    captions.fetchTranscriptFromCaptionTracks.mockResolvedValue({
      text: "Creator caption",
      segments: null,
    });
    captions.extractYoutubeDurationSeconds.mockReturnValue(null);
    captions.fetchYoutubePlayerMetadata.mockResolvedValue(null);
    ytdlp.fetchMediaMetadataWithYtDlp.mockResolvedValue({
      durationSeconds: 3300,
      viewCount: 98_765,
    });

    const result = await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: "<html></html>",
        resourceKey: null,
      },
      {
        ...baseOptions,
        youtubeTranscriptMode: "no-auto",
        ytDlpPath: "/usr/bin/yt-dlp",
      },
    );

    expect(result.metadata).toEqual(
      expect.objectContaining({
        provider: "captionTracks",
        manualOnly: true,
        durationSeconds: 3300,
        sourceMetrics: expect.objectContaining({
          platform: "youtube",
          viewCount: 98_765,
        }),
      }),
    );
    expect(ytdlp.fetchMediaMetadataWithYtDlp).toHaveBeenCalledWith(
      expect.objectContaining({ timeoutMs: expect.any(Number) }),
    );
  });

  it("preserves player view count when yt-dlp only supplies duration", async () => {
    captions.fetchTranscriptFromCaptionTracks.mockResolvedValue({
      text: "Creator caption",
      segments: null,
    });
    captions.extractYoutubePlayerMetadata.mockReturnValue({
      durationSeconds: null,
      viewCount: 19_335,
    });
    captions.extractYoutubeDurationSeconds.mockReturnValue(null);
    captions.fetchYoutubePlayerMetadata.mockResolvedValue(null);
    ytdlp.fetchMediaMetadataWithYtDlp.mockResolvedValue({
      durationSeconds: 3300,
      viewCount: null,
    });

    const result = await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: "<html></html>",
        resourceKey: null,
      },
      {
        ...baseOptions,
        youtubeTranscriptMode: "no-auto",
        ytDlpPath: "/usr/bin/yt-dlp",
      },
    );

    expect(result.metadata).toEqual(
      expect.objectContaining({
        durationSeconds: 3300,
        sourceMetrics: expect.objectContaining({
          platform: "youtube",
          viewCount: 19_335,
        }),
      }),
    );
  });

  it("falls back to yt-dlp in no-auto mode when no creator captions found", async () => {
    captions.fetchTranscriptFromCaptionTracks.mockResolvedValue(null);
    ytdlp.fetchTranscriptWithYtDlp.mockResolvedValue({
      text: "Transcribed audio",
      provider: "openai",
      error: null,
      notes: [],
    });

    const result = await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: "<html></html>",
        resourceKey: null,
      },
      {
        ...baseOptions,
        youtubeTranscriptMode: "no-auto",
        ytDlpPath: "/usr/bin/yt-dlp",
        openaiApiKey: "OPENAI",
      },
    );

    expect(result.text).toBe("Transcribed audio");
    expect(result.source).toBe("yt-dlp");
    expect(result.attemptedProviders).toEqual(["captionTracks", "yt-dlp"]);
    expect(result.notes).toContain("No creator captions found, using audio transcription");
    expect(api.extractYoutubeiTranscriptConfig).not.toHaveBeenCalled();
    expect(apify.fetchTranscriptWithApify).not.toHaveBeenCalled();
  });

  it("falls through when youtubei captions look truncated for a long video", async () => {
    api.extractYoutubeiTranscriptConfig.mockReturnValue({
      apiKey: "KEY",
      context: {},
      params: "PARAMS",
    });
    api.fetchTranscriptFromTranscriptEndpoint.mockResolvedValue({
      text: "short intro transcript only",
      segments: null,
    });
    captions.extractYoutubeDurationSeconds.mockReturnValue(1_800);
    ytdlp.fetchTranscriptWithYtDlp.mockResolvedValue({
      text: "Recovered full transcript",
      provider: "openai",
      error: null,
      notes: [],
    });

    const result = await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: "<html></html>",
        resourceKey: null,
      },
      {
        ...baseOptions,
        youtubeTranscriptMode: "auto",
        ytDlpPath: "/usr/bin/yt-dlp",
        openaiApiKey: "OPENAI",
      },
    );

    expect(result.text).toBe("Recovered full transcript");
    expect(result.source).toBe("yt-dlp");
    expect(result.attemptedProviders).toEqual(["youtubei", "captionTracks", "yt-dlp"]);
    expect(result.notes).toContain("youtubei transcript appears truncated");
  });

  it("falls through when caption track text looks truncated for a long video", async () => {
    captions.fetchTranscriptFromCaptionTracks.mockResolvedValue({
      text: "tiny caption sample",
      segments: null,
    });
    captions.extractYoutubeDurationSeconds.mockReturnValue(1_500);
    ytdlp.fetchTranscriptWithYtDlp.mockResolvedValue({
      text: "Recovered full transcript",
      provider: "openai",
      error: null,
      notes: [],
    });

    const result = await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: "<html></html>",
        resourceKey: null,
      },
      {
        ...baseOptions,
        youtubeTranscriptMode: "auto",
        ytDlpPath: "/usr/bin/yt-dlp",
        openaiApiKey: "OPENAI",
      },
    );

    expect(result.text).toBe("Recovered full transcript");
    expect(result.source).toBe("yt-dlp");
    expect(result.attemptedProviders).toEqual(["captionTracks", "yt-dlp"]);
    expect(result.notes).toContain("captionTracks transcript appears truncated");
  });

  it("returns unavailable with a note when yt-dlp finds no audio stream", async () => {
    ytdlp.fetchTranscriptWithYtDlp.mockResolvedValue({
      text: "",
      provider: null,
      error: null,
      notes: ["yt-dlp: Media has no audio stream"],
    });

    const result = await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: "<html></html>",
        resourceKey: null,
      },
      {
        ...baseOptions,
        youtubeTranscriptMode: "auto",
        ytDlpPath: "/usr/bin/yt-dlp",
        openaiApiKey: "OPENAI",
      },
    );

    expect(result.text).toBeNull();
    expect(result.source).toBe("unavailable");
    expect(result.attemptedProviders).toEqual(["captionTracks", "yt-dlp", "unavailable"]);
    expect(result.notes).toContain("yt-dlp: Media has no audio stream");
  });

  it("includes yt-dlp error message in notes when transcription fails", async () => {
    ytdlp.fetchTranscriptWithYtDlp.mockResolvedValue({
      text: null,
      provider: null,
      error: new Error("Simulated failure"),
      notes: [],
    });

    const result = await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: "<html></html>",
        resourceKey: null,
      },
      {
        ...baseOptions,
        youtubeTranscriptMode: "auto",
        ytDlpPath: "/usr/bin/yt-dlp",
        openaiApiKey: "OPENAI",
      },
    );

    expect(result.notes).toContain("yt-dlp transcription failed: Simulated failure");
  });

  it("throws yt-dlp error in yt-dlp mode", async () => {
    ytdlp.fetchTranscriptWithYtDlp.mockResolvedValue({
      text: null,
      provider: null,
      error: new Error("Critical yt-dlp failure"),
      notes: [],
    });

    await expect(
      fetchTranscript(
        {
          url: "https://www.youtube.com/watch?v=abcdefghijk",
          html: "<html></html>",
          resourceKey: null,
        },
        {
          ...baseOptions,
          youtubeTranscriptMode: "yt-dlp",
          ytDlpPath: "/usr/bin/yt-dlp",
          openaiApiKey: "OPENAI",
        },
      ),
    ).rejects.toThrow("Critical yt-dlp failure");
  });

  it("returns segments when timestamps are requested", async () => {
    captions.fetchTranscriptFromCaptionTracks.mockResolvedValue({
      text: "Creator caption",
      segments: [{ startMs: 1000, endMs: 2000, text: "Hello" }],
    });

    const result = await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: "<html></html>",
        resourceKey: null,
      },
      {
        ...baseOptions,
        youtubeTranscriptMode: "web",
        transcriptTimestamps: true,
      },
    );

    expect(result.segments).toEqual([{ startMs: 1000, endMs: 2000, text: "Hello" }]);
  });

  it("forces yt-dlp diarization and skips caption providers", async () => {
    ytdlp.fetchTranscriptWithYtDlp.mockResolvedValue({
      text: "Speaker 1: Hello\nSpeaker 2: Hi",
      provider: "elevenlabs",
      error: null,
      notes: [],
      segments: [
        { startMs: 0, endMs: 500, text: "Hello", speaker: "Speaker 1" },
        { startMs: 700, endMs: 1000, text: "Hi", speaker: "Speaker 2" },
      ],
    });

    const result = await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: "<html></html>",
        resourceKey: null,
      },
      {
        ...baseOptions,
        ytDlpPath: "/usr/bin/yt-dlp",
        elevenlabsApiKey: "ELEVEN",
        transcriptDiarization: "auto",
      },
    );

    expect(result.text).toBe("Speaker 1: Hello\nSpeaker 2: Hi");
    expect(result.segments).toEqual([
      { startMs: 0, endMs: 500, text: "Hello", speaker: "Speaker 1" },
      { startMs: 700, endMs: 1000, text: "Hi", speaker: "Speaker 2" },
    ]);
    expect(result.metadata).toEqual(
      expect.objectContaining({
        transcriptionProvider: "elevenlabs",
        diarizationProvider: "elevenlabs",
        speakerLabels: true,
      }),
    );
    expect(ytdlp.fetchTranscriptWithYtDlp).toHaveBeenCalledWith(
      expect.objectContaining({
        diarization: "auto",
        elevenlabsApiKey: "ELEVEN",
      }),
    );
    expect(api.fetchTranscriptFromTranscriptEndpoint).not.toHaveBeenCalled();
    expect(captions.fetchTranscriptFromCaptionTracks).not.toHaveBeenCalled();
  });

  it("does not expose timestamp segments for diarization-only transcript resolution", async () => {
    ytdlp.fetchTranscriptWithYtDlp.mockResolvedValue({
      text: "Speaker 1: Hello\nSpeaker 2: Hi",
      provider: "elevenlabs",
      error: null,
      notes: [],
      segments: [
        { startMs: 0, endMs: 500, text: "Hello", speaker: "Speaker 1" },
        { startMs: 700, endMs: 1000, text: "Hi", speaker: "Speaker 2" },
      ],
    });

    const result = await resolveTranscriptForLink(
      "https://www.youtube.com/watch?v=abcdefghijk",
      "<html></html>",
      {
        fetch: baseOptions.fetch,
        apifyApiToken: null,
        ytDlpPath: "/usr/bin/yt-dlp",
        groqApiKey: null,
        elevenlabsApiKey: "ELEVEN",
        geminiApiKey: null,
        falApiKey: null,
        openaiApiKey: null,
        scrapeWithFirecrawl: null,
        convertHtmlToMarkdown: null,
        transcriptCache: null,
        readTweetWithBird: null,
      },
      {
        transcriptDiarization: "auto",
        transcriptTimestamps: false,
      },
    );

    expect(result.text).toBe("Speaker 1: Hello\nSpeaker 2: Hi");
    expect(result.segments).toBeNull();
    expect(result.metadata).toEqual(
      expect.objectContaining({
        speakerLabels: true,
        segments: [
          { startMs: 0, endMs: 500, text: "Hello", speaker: "Speaker 1" },
          { startMs: 700, endMs: 1000, text: "Hi", speaker: "Speaker 2" },
        ],
      }),
    );
  });

  it("forces yt-dlp diarization even when HTML is unavailable", async () => {
    ytdlp.fetchTranscriptWithYtDlp.mockResolvedValue({
      text: "Speaker 1: Hello\nSpeaker 2: Hi",
      provider: "elevenlabs",
      error: null,
      notes: [],
      segments: [
        { startMs: 0, endMs: 500, text: "Hello", speaker: "Speaker 1" },
        { startMs: 700, endMs: 1000, text: "Hi", speaker: "Speaker 2" },
      ],
    });

    const result = await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: null,
        resourceKey: null,
      },
      {
        ...baseOptions,
        ytDlpPath: "/usr/bin/yt-dlp",
        elevenlabsApiKey: "ELEVEN",
        transcriptDiarization: "auto",
      },
    );

    expect(result.text).toBe("Speaker 1: Hello\nSpeaker 2: Hi");
    expect(result.source).toBe("yt-dlp");
    expect(result.attemptedProviders).toEqual(["yt-dlp"]);
    expect(result.metadata).toEqual(
      expect.objectContaining({
        transcriptionProvider: "elevenlabs",
        diarizationProvider: "elevenlabs",
        speakerLabels: true,
      }),
    );
    expect(api.fetchTranscriptFromTranscriptEndpoint).not.toHaveBeenCalled();
    expect(captions.fetchTranscriptFromCaptionTracks).not.toHaveBeenCalled();
  });

  it("uses native YouTube media in no-auto mode when yt-dlp is unavailable", async () => {
    nativeMedia.tryNativeYoutubeMediaTranscript.mockImplementation(async (flow) => {
      flow.attemptedProviders.push("youtube-media");
      return {
        text: "Native audio transcript",
        source: "youtube-media",
        attemptedProviders: flow.attemptedProviders,
      };
    });

    const result = await fetchTranscript(
      {
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        html: "<html></html>",
        resourceKey: null,
      },
      {
        ...baseOptions,
        youtubeTranscriptMode: "no-auto",
        ytDlpPath: null,
        openaiApiKey: "OPENAI",
      },
    );

    expect(result.text).toBe("Native audio transcript");
    expect(result.source).toBe("youtube-media");
    expect(result.attemptedProviders).toEqual(["captionTracks", "youtube-media"]);
    expect(captions.fetchTranscriptFromCaptionTracks).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ skipAutoGenerated: true }),
    );
    expect(nativeMedia.tryNativeYoutubeMediaTranscript).toHaveBeenCalled();
    expect(api.extractYoutubeiTranscriptConfig).not.toHaveBeenCalled();
    expect(apify.fetchTranscriptWithApify).not.toHaveBeenCalled();
    expect(ytdlp.fetchTranscriptWithYtDlp).not.toHaveBeenCalled();
  });
});
