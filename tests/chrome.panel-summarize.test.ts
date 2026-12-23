import { selectBrowserCaptionMode } from "@steipete/summarize-core/content/browser-html";
import { describe, expect, it, vi } from "vitest";
import { friendlyFetchError } from "../apps/chrome-extension/src/entrypoints/background/daemon-client.js";
import { summarizeActiveTab } from "../apps/chrome-extension/src/entrypoints/background/panel-summarize.js";
import { buildSummarizeRequestBody } from "../apps/chrome-extension/src/lib/daemon-payload.js";
import { message } from "../apps/chrome-extension/src/lib/i18n";
import { panelUrlsMatch } from "../apps/chrome-extension/src/lib/panel-url";
import { defaultSettings } from "../apps/chrome-extension/src/lib/settings.js";

const youtubeUrl = "https://www.youtube.com/watch?v=KnUFH5GX_fI";
const browserMediaDiagnostics = {
  chunksProcessed: 1,
  chunksTotal: 1,
  codec: "opus",
  decoder: "mediabunny-webcodecs" as const,
  durationSeconds: 42,
  input: "url-range" as const,
  whisper: { device: "wasm" as const, loadMs: 10, reused: false },
};

function createHarness(lastSummarizedUrl: string | null = null) {
  const session = {
    windowId: 1,
    runController: null,
    inflightUrl: null,
    inflightRequest: null,
    lastSummarizedUrl,
    activeSummaryRun: null,
    daemonRecovery: { recordFailure: vi.fn() },
    daemonStatus: { markReady: vi.fn() },
  };
  const sent: unknown[] = [];
  const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    return {
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({ ok: true, id: body.slides ? "summary-with-slides" : "summary" }),
    } as Response;
  });

  return {
    session,
    sent,
    fetchImpl,
    summarize: (overrides: Partial<Parameters<typeof summarizeActiveTab>[0]> = {}) =>
      summarizeActiveTab({
        session,
        reason: "panel-open",
        loadSettings: vi.fn(async () => ({
          ...defaultSettings,
          token: "token",
          autoSummarize: true,
          slidesEnabled: true,
          slidesParallel: true,
          slideRuntime: "daemon",
          summaryRuntime: "daemon",
          summaryTimestamps: true,
        })),
        emitState: vi.fn(),
        getActiveTab: vi.fn(async () => ({
          id: 7,
          windowId: 1,
          url: youtubeUrl,
          title: "YouTube",
        })),
        canSummarizeUrl: () => true,
        panelSessionStore: {
          isPanelOpen: () => true,
          setCachedExtract: vi.fn(),
        },
        sendStatus: vi.fn(),
        send: (message) => {
          sent.push(message);
        },
        fetchImpl: fetchImpl as unknown as typeof fetch,
        extractFromTab: vi.fn(),
        urlsMatch: (left, right) => left === right,
        buildSummarizeRequestBody,
        friendlyFetchError,
        isDaemonUnreachableError: () => false,
        logPanel: vi.fn(),
        ...overrides,
      }),
  };
}

describe("chrome panel summarize", () => {
  it.each([false, true])(
    "summarizes the next Bilibili part from its long captions (daemon slides=%s)",
    async (slidesEnabled) => {
      const firstPart = "https://www.bilibili.com/video/BV1ipnr6cExW/";
      const harness = createHarness(firstPart);
      const url = `${firstPart}?p=2`;
      const transcriptTimedText = `[0:01] ${"Selected part caption. ".repeat(100)}`;
      const text = `Transcript:\n${transcriptTimedText}`;
      const result = {
        ok: true,
        url,
        text,
        transcriptTimedText,
        truncated: false,
        durationSeconds: 567,
        language: "ai-zh",
        generated: true,
      };
      vi.stubGlobal("chrome", { scripting: { executeScript: async () => [{ result }] } });
      try {
        await harness.summarize({
          urlsMatch: panelUrlsMatch,
          loadSettings: async () => ({
            ...defaultSettings,
            token: "token",
            summaryRuntime: "daemon",
            slideRuntime: "daemon",
            slidesEnabled,
          }),
          getActiveTab: async () => ({ id: 7, windowId: 1, url, title: "Bilibili video" }),
        });
        expect(harness.fetchImpl).toHaveBeenCalledOnce();
        const body = JSON.parse(String(harness.fetchImpl.mock.calls[0]?.[1]?.body));
        expect(body).toMatchObject({ url, text, timestamps: true, mode: "page" });
        expect(body.videoMode).toBeUndefined();
        expect(body.slides).toBeUndefined();
        expect(harness.sent).toMatchObject([{ type: "run:start", run: { slides: false } }]);
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it("shows Bilibili login and Page choices when captions and blob audio are unavailable", async () => {
    const harness = createHarness();
    const url = "https://www.bilibili.com/video/BV1ipnr6cExW/";
    const transcribeMediaLocally = vi.fn(async () => ({
      ok: false as const,
      error: "The active media source is not fetchable outside the page.",
    }));
    vi.stubGlobal("chrome", {
      scripting: {
        executeScript: vi.fn(async () => [
          {
            result: {
              ok: false,
              reason: "failed",
              error: "No Bilibili caption tracks are available in this browser session.",
            },
          },
        ]),
      },
    });
    try {
      await harness.summarize({
        reason: "manual",
        loadSettings: vi.fn(async () => ({
          ...defaultSettings,
          token: "",
          model: "browser/gemini-nano",
          slidesEnabled: false,
        })),
        getActiveTab: vi.fn(async () => ({ id: 7, windowId: 1, url, title: "Bilibili video" })),
        transcribeMediaLocally,
      });
      expect(transcribeMediaLocally).toHaveBeenCalledOnce();
      expect(harness.fetchImpl).not.toHaveBeenCalled();
      expect(harness.sent).toEqual([
        {
          type: "run:error",
          message:
            "Bilibili captions are unavailable in this browser session. Check that you are signed in to Bilibili, or choose Page to summarize the page text.",
          localized: { key: "error.bilibiliCaptionsUnavailable", values: {} },
        },
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not ask the daemon to retry a blocked Bilibili request", async () => {
    const harness = createHarness();
    const url = "https://www.bilibili.com/video/BV1ipnr6cExW/";
    vi.stubGlobal("chrome", {
      scripting: {
        executeScript: async () => [
          { result: { ok: false, reason: "blocked", error: "Bilibili player: HTTP 412" } },
        ],
      },
    });
    try {
      await harness.summarize({
        getActiveTab: vi.fn(async () => ({ id: 7, windowId: 1, url, title: "Bilibili video" })),
      });
      expect(harness.fetchImpl).not.toHaveBeenCalled();
      expect(harness.sent).toMatchObject([
        { type: "run:error", localized: { key: "error.bilibiliCaptionsUnavailable" } },
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps caption diagnostics distinct from a daemon URL transcription request failure", async () => {
    const harness = createHarness();
    const url = "https://www.bilibili.com/video/BV1ipnr6cExW/?p=2";
    const logPanel = vi.fn();
    const error = "Bilibili captions: ai-zh=timeout";
    vi.stubGlobal("chrome", {
      scripting: {
        executeScript: async () => [{ result: { ok: false, reason: "failed", error } }],
      },
    });
    try {
      harness.fetchImpl.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      await harness.summarize({
        getActiveTab: vi.fn(async () => ({ id: 7, windowId: 1, url, title: "Bilibili video" })),
        logPanel,
      });
      expect(logPanel).toHaveBeenCalledWith("extract:bilibili:captions", { ok: false, error });
      const [, init] = harness.fetchImpl.mock.calls[0];
      expect(JSON.parse(String(init?.body))).toMatchObject({
        url,
        mode: "url",
        videoMode: "transcript",
      });
      expect(harness.sent).toMatchObject([
        { type: "run:error", localized: { key: "error.fetch" } },
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("honors a manual context-menu request with Auto off and rejects a changed target", async () => {
    const harness = createHarness();
    const loadSettings = vi.fn(async () => ({
      ...defaultSettings,
      token: "token",
      autoSummarize: false,
      summaryRuntime: "daemon" as const,
      slideRuntime: "daemon" as const,
    }));
    await harness.summarize({
      reason: "manual",
      loadSettings,
      opts: { expectedTab: { id: 8, url: youtubeUrl } },
    });
    expect(harness.fetchImpl).not.toHaveBeenCalled();
    await harness.summarize({
      reason: "manual",
      loadSettings,
      opts: { expectedTab: { id: 7, url: youtubeUrl } },
    });
    expect(harness.fetchImpl).toHaveBeenCalledOnce();
    expect((await loadSettings()).autoSummarize).toBe(false);
  });

  it("uses one daemon summarize request for YouTube slides", async () => {
    const harness = createHarness();

    await harness.summarize();

    expect(harness.fetchImpl).toHaveBeenCalledOnce();
    const [, init] = harness.fetchImpl.mock.calls[0];
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    expect(body).toMatchObject({
      url: youtubeUrl,
      mode: "url",
      timestamps: true,
      slides: true,
    });
    expect(body.videoMode).toBeUndefined();
    expect(body.extractOnly).toBeUndefined();
    expect(harness.sent).toEqual([
      {
        type: "run:start",
        run: {
          id: "summary-with-slides",
          url: youtubeUrl,
          title: "YouTube",
          model: defaultSettings.model,
          reason: "panel-open",
          slides: true,
        },
      },
    ]);
    expect(harness.session.lastSummarizedUrl).toBeNull();
  });

  it("keeps daemon slides on YouTube URL mode when Chrome already has a transcript", async () => {
    const harness = createHarness();

    await harness.summarize({
      extractYouTubeTranscript: vi.fn(async () => ({
        ok: true as const,
        url: youtubeUrl,
        text: "Caption transcript.",
        transcriptTimedText: "[0:00] Caption transcript.",
        truncated: false,
        durationSeconds: 42,
      })),
    });

    expect(harness.fetchImpl).toHaveBeenCalledOnce();
    const [, init] = harness.fetchImpl.mock.calls[0];
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    expect(body).toMatchObject({
      url: youtubeUrl,
      mode: "url",
      timestamps: true,
      slides: true,
    });
  });

  it("dedupes automatic starts for the current inflight URL", async () => {
    const harness = createHarness();
    harness.session.inflightUrl = youtubeUrl;
    harness.session.inflightRequest = { url: youtubeUrl, inputMode: "video", slides: true };

    await harness.summarize();

    expect(harness.fetchImpl).not.toHaveBeenCalled();
    expect(harness.sent).toEqual([]);
  });

  it("does not dedupe when slides settings change for the same URL", async () => {
    const harness = createHarness();
    let slidesEnabled = false;

    await harness.summarize({
      reason: "manual",
      loadSettings: vi.fn(async () => ({
        ...defaultSettings,
        token: "token",
        autoSummarize: true,
        slidesEnabled,
        slidesParallel: true,
        slideRuntime: "daemon",
        summaryRuntime: "daemon",
        summaryTimestamps: true,
      })),
    });
    slidesEnabled = true;
    await harness.summarize({
      reason: "manual",
      loadSettings: vi.fn(async () => ({
        ...defaultSettings,
        token: "token",
        autoSummarize: true,
        slidesEnabled,
        slidesParallel: true,
        slideRuntime: "daemon",
        summaryRuntime: "daemon",
        summaryTimestamps: true,
      })),
    });

    expect(harness.fetchImpl).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(String(harness.fetchImpl.mock.calls[0]?.[1]?.body ?? "{}")) as
      | Record<string, unknown>
      | undefined;
    const secondBody = JSON.parse(String(harness.fetchImpl.mock.calls[1]?.[1]?.body ?? "{}")) as
      | Record<string, unknown>
      | undefined;
    expect(firstBody?.slides).not.toBe(true);
    expect(secondBody?.slides).toBe(true);
  });

  it("keeps non-YouTube URL-preferred pages out of the video transcript path", async () => {
    const harness = createHarness();
    const url = "https://x.com/example/status/1234567890123456789";
    const overrides = {
      getActiveTab: vi.fn(async () => ({
        id: 7,
        windowId: 1,
        url,
        title: "Post",
      })),
      extractFromTab: vi.fn(async () => ({
        ok: true,
        data: {
          ok: true,
          url,
          title: "Post",
          text: "post text",
          truncated: false,
          media: null,
        },
      })),
    };

    await harness.summarize(overrides);
    await harness.summarize(overrides);

    expect(harness.fetchImpl).toHaveBeenCalledOnce();
    const [, init] = harness.fetchImpl.mock.calls[0];
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    expect(body).toMatchObject({
      url,
      text: "post text",
      slides: true,
    });
    expect(body.mode).toBeUndefined();
    expect(body.videoMode).toBeUndefined();
  });

  it.each([
    { text: "Article. ".repeat(200), primary: false, video: false, loaded: false },
    { text: "A short episode description", primary: false, video: true, loaded: false },
    { text: "A short episode description", primary: false, video: true, loaded: true },
    { text: "Show notes. ".repeat(200), primary: true, video: true, loaded: true },
    { text: "Show notes. ".repeat(200), primary: true, video: true, loaded: false },
  ])(
    "uses page text unless media is primary or the page is thin (video=$video)",
    async ({ text, primary, video, loaded }) => {
      const harness = createHarness();
      const url = "https://example.com/story";
      await harness.summarize({
        getActiveTab: async () => ({ id: 7, windowId: 1, url, title: "Story" }),
        extractFromTab: async () => ({
          ok: true,
          data: {
            ok: true,
            url,
            title: "Story",
            text,
            truncated: false,
            captions: loaded
              ? {
                  text: "Usable captions",
                  timed: { text: "[0:02] Usable captions", truncated: false },
                  truncated: false,
                  mode: "prefer",
                }
              : null,
            media: { hasVideo: true, hasAudio: true, hasCaptions: true, primary },
          },
        }),
      });
      expect(harness.fetchImpl).toHaveBeenCalledTimes(video ? 1 : 2);
      const body = JSON.parse(String(harness.fetchImpl.mock.calls.at(-1)?.[1]?.body));
      expect(body.text).toBe(loaded ? "[0:02] Usable captions" : text);
      expect(body.videoMode).toBe(video && !primary ? "transcript" : undefined);
      expect(body.mode).toBe(video ? "url" : undefined);
      expect(body.slides).toBe(video ? true : undefined);
      expect(body.timestamps).toBe(video ? true : undefined);
    },
  );

  it.each([false, true])(
    "uses the daemon's selection for a disabled track or primary YouTube embed (youtube=%s)",
    async (youtube) => {
      const harness = createHarness();
      const url = "https://example.com/story?id=2#chapter";
      const text = "The main article. ".repeat(150);
      const combined = `Article:\n${text}\n\nEmbedded media transcript:\n${"A distinct transcript. ".repeat(80)}`;
      harness.fetchImpl.mockResolvedValueOnce(
        Response.json({
          ok: true,
          extracted: {
            url: "https://example.com/story?id=2",
            content: combined,
            diagnostics: {
              embeddedVideo: {
                source: youtube ? "iframe" : "track",
                composition: "both",
                used: true,
                confidence: "high",
              },
            },
          },
        }),
      );
      await harness.summarize({
        loadSettings: async () => ({
          ...defaultSettings,
          token: "token",
          autoSummarize: true,
          summaryRuntime: "daemon",
          slidesEnabled: true,
          slideRuntime: "daemon",
          youtubeMode: "no-auto",
        }),
        getActiveTab: async () => ({ id: 7, windowId: 1, url, title: "Story" }),
        extractFromTab: async () => ({
          ok: true,
          data: {
            ok: true,
            url,
            title: "Story",
            text,
            truncated: false,
            media: {
              hasVideo: true,
              hasAudio: false,
              hasCaptions: true,
              youtubeEmbed: youtube,
            },
            captions: youtube
              ? {
                  text: "Short clip",
                  truncated: false,
                  timed: { text: "[0:00] Short clip", truncated: false },
                  mode: "off",
                }
              : null,
          },
        }),
      });
      const requests = harness.fetchImpl.mock.calls.map(([, init]) =>
        JSON.parse(String(init?.body)),
      );
      expect(requests[0]).toMatchObject({
        extractOnly: true,
        youtube: "no-auto",
        videoMode: "auto",
        embeddedVideo: "auto",
      });
      expect(requests[1].text).toBe(combined);
      expect(requests[1].videoMode).toBeUndefined();
      expect(requests[1].slides).toBe(youtube ? true : undefined);
      expect(requests[1].mode).toBe(youtube ? "url" : undefined);
    },
  );

  it.each([false, true])(
    "keeps podcast previews out of daemon input (explicit page=%s)",
    async (page) => {
      const harness = createHarness();
      const url = "https://podcasts.apple.com/us/podcast/example/id123?i=456";
      await harness.summarize({
        reason: "manual",
        opts: page ? { inputMode: "page" } : undefined,
        loadSettings: async () => ({
          ...defaultSettings,
          token: "token",
          summaryRuntime: "daemon",
          slidesEnabled: false,
        }),
        getActiveTab: async () => ({ id: 7, windowId: 1, url, title: "Episode" }),
        extractFromTab: async () => ({
          ok: true,
          data: {
            ok: true,
            url,
            title: "Episode",
            text: "Show notes",
            truncated: false,
            media: { hasVideo: false, hasAudio: true, hasCaptions: true },
            captions: {
              text: "Preview",
              timed: { text: "[0:00] Preview", truncated: false },
              truncated: false,
              mode: "prefer",
            },
          },
        }),
      });
      const body = JSON.parse(String(harness.fetchImpl.mock.calls[0]?.[1]?.body));
      expect(body).toMatchObject({ mode: page ? "page" : "url", text: "Show notes" });
    },
  );

  it("sends captions loaded only in the tab as the daemon's page input", async () => {
    const harness = createHarness();
    const url = "https://example.com/talk";
    await harness.summarize({
      reason: "manual",
      loadSettings: async () => ({
        ...defaultSettings,
        token: "token",
        summaryRuntime: "daemon",
        summaryTimestamps: true,
        slidesEnabled: false,
      }),
      getActiveTab: async () => ({ id: 7, windowId: 1, url, title: "Talk" }),
      extractFromTab: async () => ({
        ok: true,
        data: {
          ok: true,
          url,
          title: "Talk",
          text: "Intro",
          truncated: false,
          media: { hasVideo: true, hasAudio: false, hasCaptions: true, primary: true },
          captions: {
            text: "Caption from a runtime track.",
            timed: { text: "[0:03] Caption from a runtime track.", truncated: false },
            truncated: false,
            mode: "prefer",
          },
        },
      }),
    });
    const body = JSON.parse(String(harness.fetchImpl.mock.calls[0]?.[1]?.body));
    expect(body).toMatchObject({
      mode: "page",
      text: "[0:03] Caption from a runtime track.",
      timestamps: true,
    });
    expect(body.videoMode).toBeUndefined();
  });

  it("does not infer Loom video, timestamps, or slides from page media flags", async () => {
    const harness = createHarness();
    const url = "https://www.loom.com/share/ef3224a48a084371bd6d766ee81f083f";

    await harness.summarize({
      reason: "manual",
      loadSettings: vi.fn(async () => ({
        ...defaultSettings,
        token: "token",
        autoSummarize: true,
        slidesEnabled: true,
        slideRuntime: "daemon",
        summaryRuntime: "daemon",
        summaryTimestamps: true,
      })),
      getActiveTab: vi.fn(async () => ({ id: 7, windowId: 1, url, title: "Loom" })),
      extractFromTab: vi.fn(async () => ({
        ok: true,
        data: {
          ok: true,
          url,
          title: "Loom",
          text: "Recording landing page",
          truncated: false,
          media: { hasVideo: true, hasAudio: true, hasCaptions: false },
        },
      })),
    });

    expect(harness.fetchImpl).toHaveBeenCalledOnce();
    const body = JSON.parse(String(harness.fetchImpl.mock.calls[0]?.[1]?.body ?? "{}")) as Record<
      string,
      unknown
    >;
    expect(body.videoMode).toBeUndefined();
    expect(body.mode).toBeUndefined();
    expect(body.timestamps).toBeUndefined();
    expect(body.slides).toBeUndefined();
  });

  it("sends explicit Loom video selection as transcript mode", async () => {
    const harness = createHarness();
    const url = "https://www.loom.com/share/ef3224a48a084371bd6d766ee81f083f";

    await harness.summarize({
      reason: "manual",
      opts: { inputMode: "video" },
      loadSettings: vi.fn(async () => ({
        ...defaultSettings,
        token: "token",
        autoSummarize: true,
        slidesEnabled: false,
        summaryRuntime: "daemon",
      })),
      getActiveTab: vi.fn(async () => ({ id: 7, windowId: 1, url, title: "Loom" })),
      extractFromTab: vi.fn(async () => ({
        ok: true,
        data: {
          ok: true,
          url,
          title: "Loom",
          text: "Recording landing page",
          truncated: false,
          media: { hasVideo: true, hasAudio: true, hasCaptions: false },
        },
      })),
    });

    expect(harness.fetchImpl).toHaveBeenCalledOnce();
    const body = JSON.parse(String(harness.fetchImpl.mock.calls[0]?.[1]?.body ?? "{}")) as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({ mode: "url", videoMode: "transcript" });
  });

  it("uses a local browser summary snapshot without a daemon token in browser runtime", async () => {
    const harness = createHarness();
    const url = "https://example.com/article";
    const emitState = vi.fn();
    const sendStatus = vi.fn();

    await harness.summarize({
      reason: "manual",
      loadSettings: vi.fn(async () => ({
        ...defaultSettings,
        token: "",
        autoSummarize: true,
        slidesEnabled: false,
        slideRuntime: "browser",
      })),
      emitState,
      sendStatus,
      getActiveTab: vi.fn(async () => ({
        id: 7,
        windowId: 1,
        url,
        title: "Browser Article",
      })),
      extractFromTab: vi.fn(async () => ({
        ok: true,
        data: {
          ok: true,
          url,
          title: "Browser Article",
          text: "First sentence. Second sentence. Third sentence.",
          truncated: false,
          media: null,
        },
      })),
    });

    expect(emitState).not.toHaveBeenCalledWith(expect.anything(), "Setup required (missing token)");
    expect(harness.fetchImpl).not.toHaveBeenCalled();
    expect(harness.sent).toHaveLength(1);
    expect(harness.sent[0]).toMatchObject({
      type: "run:snapshot",
      run: {
        url,
        title: "Browser Article",
        model: "Browser",
        reason: "manual",
        slides: false,
      },
      markdown: expect.stringContaining("First sentence\\."),
      browserAi: {
        text: "First sentence. Second sentence. Third sentence.",
        length: "long",
        keyMoments: [],
      },
    });
    expect(harness.session.lastSummarizedUrl).toBe(url);
    expect(sendStatus).toHaveBeenLastCalledWith("");
  });

  it("does not coalesce a manual Browser summary behind a recent automatic fallback", async () => {
    const harness = createHarness();
    const url = "https://example.com/article";
    const overrides = {
      loadSettings: vi.fn(async () => ({
        ...defaultSettings,
        token: "",
        autoSummarize: true,
        slidesEnabled: false,
        slideRuntime: "browser" as const,
      })),
      getActiveTab: vi.fn(async () => ({
        id: 7,
        windowId: 1,
        url,
        title: "Browser Article",
      })),
      extractFromTab: vi.fn(async () => ({
        ok: true as const,
        data: {
          ok: true as const,
          url,
          title: "Browser Article",
          text: "First sentence. Second sentence.",
          truncated: false,
          media: null,
        },
      })),
    };

    await harness.summarize({ ...overrides, reason: "panel-open" });
    await harness.summarize({ ...overrides, reason: "manual" });

    expect(harness.sent).toHaveLength(2);
    expect(harness.sent).toEqual([
      expect.objectContaining({ type: "run:snapshot" }),
      expect.objectContaining({ type: "run:snapshot" }),
    ]);
  });

  it("transcribes a captionless YouTube tab locally without a daemon token", async () => {
    const harness = createHarness();
    const transcribeYouTubeLocally = vi.fn(async () => ({
      ok: true as const,
      url: youtubeUrl,
      text: "Local Whisper transcript.",
      transcriptTimedText: "[0:00] Local Whisper transcript.",
      truncated: false,
      durationSeconds: 42,
      mediaSource: "sabr" as const,
      diagnostics: browserMediaDiagnostics,
    }));

    await harness.summarize({
      reason: "manual",
      loadSettings: vi.fn(async () => ({
        ...defaultSettings,
        token: "",
        autoSummarize: true,
        slidesEnabled: false,
        slideRuntime: "browser",
      })),
      extractFromTab: vi.fn(async () => ({
        ok: true,
        data: {
          ok: true,
          url: youtubeUrl,
          title: "YouTube",
          text: "Video description without captions.",
          truncated: false,
          media: { hasVideo: true, hasAudio: true, hasCaptions: false },
        },
      })),
      transcribeYouTubeLocally,
    });

    expect(transcribeYouTubeLocally).toHaveBeenCalledWith({
      tabId: 7,
      maxChars: defaultSettings.maxChars,
      onStatus: expect.any(Function),
    });
    expect(harness.fetchImpl).not.toHaveBeenCalled();
    expect(harness.sent[0]).toMatchObject({
      type: "run:snapshot",
      markdown: expect.stringContaining("Local Whisper transcript"),
    });
  });

  it("falls through to local transcription when the YouTube caption probe stalls", async () => {
    const harness = createHarness();
    const transcribeYouTubeLocally = vi.fn(async () => ({
      ok: true as const,
      url: youtubeUrl,
      text: "Timed fallback transcript.",
      transcriptTimedText: "[0:00] Timed fallback transcript.",
      truncated: false,
      durationSeconds: 42,
      mediaSource: "android-vr" as const,
      diagnostics: browserMediaDiagnostics,
    }));

    await harness.summarize({
      reason: "manual",
      loadSettings: vi.fn(async () => ({
        ...defaultSettings,
        token: "",
        autoSummarize: true,
        slidesEnabled: false,
        slideRuntime: "browser",
      })),
      extractYouTubeTranscript: vi.fn(async () => await new Promise(() => {})),
      youtubeTranscriptTimeoutMs: 1,
      extractFromTab: vi.fn(async () => ({
        ok: true,
        data: {
          ok: true,
          url: youtubeUrl,
          title: "YouTube",
          text: "Description only.",
          truncated: false,
          media: { hasVideo: true, hasAudio: true, hasCaptions: false },
        },
      })),
      transcribeYouTubeLocally,
    });

    expect(transcribeYouTubeLocally).toHaveBeenCalledOnce();
    expect(harness.sent[0]).toMatchObject({
      type: "run:snapshot",
      markdown: expect.stringContaining("Timed fallback transcript"),
    });
  });

  it.each([
    { explicit: false, maxChars: 600 },
    { explicit: false, maxChars: 120_000 },
    { explicit: true, maxChars: 120_000 },
  ])(
    "preserves show notes in browser mode unless Video is explicit (explicit=$explicit, budget=$maxChars)",
    async ({ explicit, maxChars }) => {
      const harness = createHarness();
      const url = "https://example.com/talk";
      const notes = "The speaker explains the motivation for this project. ".repeat(60);
      const talk = "Here is the recording of our presentation. ".repeat(40);
      await harness.summarize({
        reason: "manual",
        opts: explicit ? { inputMode: "video" } : undefined,
        loadSettings: async () => ({
          ...defaultSettings,
          token: "",
          slidesEnabled: false,
          maxChars,
          summaryTimestamps: true,
        }),
        getActiveTab: async () => ({ id: 7, windowId: 1, url, title: "Talk" }),
        extractFromTab: async (_, limit) => ({
          ok: true,
          data: {
            ok: true,
            url,
            title: "Talk",
            text: notes.slice(0, limit),
            truncated: notes.length > limit,
            media: { hasVideo: true, hasAudio: false, hasCaptions: true, primary: true },
          },
        }),
        transcribeMediaLocally: async ({ maxChars: limit }) => ({
          ok: true,
          url,
          text: talk.slice(0, limit),
          transcriptTimedText: `[0:00] ${talk}`,
          truncated: talk.length > limit,
          durationSeconds: 300,
          source: "embedded",
          diagnostics: browserMediaDiagnostics,
        }),
      });
      if (maxChars === 600) {
        const source = (harness.sent[0] as { browserAi: { text: string } }).browserAi.text;
        expect(source.length).toBeLessThanOrEqual(maxChars);
        expect(source).toContain("Article:\nThe speaker");
        expect(source).toContain("Embedded media transcript:\n[0:00] Here is the recording");
        return;
      }
      expect(harness.sent[0]).toMatchObject({
        type: "run:snapshot",
        browserAi: {
          text: explicit
            ? talk.trim()
            : `Article:\n${notes.trim()}\n\nEmbedded media transcript:\n[0:00] ${talk.trim()}`,
        },
      });
    },
  );

  it.each([false, true])(
    "uses loaded article captions without transcribing audio (substantial=%s)",
    async (substantial) => {
      const harness = createHarness();
      const url = "https://example.com/story";
      const text = "The story of an important discovery. ".repeat(100).trim();
      const caption = "A scientist explains the discovery. ".repeat(substantial ? 50 : 1).trim();
      const transcribeMediaLocally = vi.fn();
      await harness.summarize({
        reason: "manual",
        loadSettings: async () => ({ ...defaultSettings, token: "", slidesEnabled: false }),
        getActiveTab: async () => ({ id: 7, windowId: 1, url, title: "Story" }),
        extractFromTab: async () => ({
          ok: true,
          data: {
            ok: true,
            url,
            title: "Story",
            text,
            truncated: false,
            captions: {
              text: caption,
              timed: { text: `[0:02] ${caption}`, truncated: false },
              truncated: false,
              mode: selectBrowserCaptionMode(text, caption, false),
            },
            media: { hasVideo: true, hasAudio: false, hasCaptions: true },
          },
        }),
        transcribeMediaLocally,
      });
      expect(transcribeMediaLocally).not.toHaveBeenCalled();
      expect(harness.sent[0]).toMatchObject({
        type: "run:snapshot",
        browserAi: {
          text: substantial
            ? `Article:\n${text}\n\nEmbedded media transcript:\n[0:02] ${caption}`
            : text,
        },
      });
    },
  );

  it("keeps explicit Page selection out of local YouTube transcription", async () => {
    const harness = createHarness();
    const transcribeYouTubeLocally = vi.fn();
    await harness.summarize({
      reason: "manual",
      opts: { inputMode: "page" },
      loadSettings: async () => ({ ...defaultSettings, token: "", slidesEnabled: false }),
      extractFromTab: async () => ({
        ok: true,
        data: {
          ok: true,
          url: youtubeUrl,
          title: "Talk",
          text: "The selected page.",
          truncated: false,
          media: { hasVideo: true, hasAudio: true, hasCaptions: true },
        },
      }),
      transcribeYouTubeLocally,
    });
    expect(transcribeYouTubeLocally).not.toHaveBeenCalled();
    expect(harness.sent[0]).toMatchObject({ browserAi: { text: "The selected page." } });
  });

  it("transcribes direct media locally in browser runtime", async () => {
    const harness = createHarness();
    const url = "https://media.example/episode.mp3";
    const transcribeMediaLocally = vi.fn(async () => ({
      ok: true as const,
      url,
      text: "Direct media transcript.",
      transcriptTimedText: "[0:00] Direct media transcript.",
      truncated: false,
      durationSeconds: 42,
      source: "direct" as const,
      diagnostics: browserMediaDiagnostics,
    }));

    await harness.summarize({
      reason: "manual",
      loadSettings: vi.fn(async () => ({
        ...defaultSettings,
        token: "",
        autoSummarize: true,
        slidesEnabled: false,
        slideRuntime: "browser",
      })),
      getActiveTab: vi.fn(async () => ({
        id: 7,
        windowId: 1,
        url,
        title: "Episode",
      })),
      extractFromTab: vi.fn(async () => ({
        ok: true,
        data: {
          ok: true,
          url,
          title: "Episode",
          text: "",
          truncated: false,
          media: { hasVideo: false, hasAudio: true, hasCaptions: false },
        },
      })),
      transcribeMediaLocally,
    });

    expect(transcribeMediaLocally).toHaveBeenCalledWith({
      tabId: 7,
      tabUrl: url,
      maxChars: defaultSettings.maxChars,
      onStatus: expect.any(Function),
    });
    expect(harness.sent[0]).toMatchObject({
      type: "run:snapshot",
      markdown: expect.stringContaining("Direct media transcript"),
    });
  });

  it("keeps browser summaries local when browser runtime has a daemon token", async () => {
    const harness = createHarness();
    const url = "https://example.com/article";

    await harness.summarize({
      reason: "manual",
      loadSettings: vi.fn(async () => ({
        ...defaultSettings,
        token: "token",
        autoSummarize: true,
        slidesEnabled: false,
        slideRuntime: "browser",
      })),
      getActiveTab: vi.fn(async () => ({
        id: 7,
        windowId: 1,
        url,
        title: "Browser Article",
      })),
      extractFromTab: vi.fn(async () => ({
        ok: true,
        data: {
          ok: true,
          url,
          title: "Browser Article",
          text: "First sentence. Second sentence.",
          truncated: false,
          media: null,
        },
      })),
    });

    expect(harness.fetchImpl).not.toHaveBeenCalled();
    expect(harness.sent[0]).toMatchObject({
      type: "run:snapshot",
      run: {
        url,
        title: "Browser Article",
        model: "Browser",
        reason: "manual",
        slides: false,
      },
    });
  });

  it("keeps explicit Gemini Nano summaries local in Daemon mode", async () => {
    const harness = createHarness();
    const url = "https://example.com/article";

    await harness.summarize({
      reason: "manual",
      loadSettings: vi.fn(async () => ({
        ...defaultSettings,
        token: "token",
        summaryRuntime: "daemon",
        model: "browser/gemini-nano",
        autoSummarize: true,
        slidesEnabled: false,
        slideRuntime: "browser",
      })),
      getActiveTab: vi.fn(async () => ({
        id: 7,
        windowId: 1,
        url,
        title: "Nano Article",
      })),
      extractFromTab: vi.fn(async () => ({
        ok: true,
        data: {
          ok: true,
          url,
          title: "Nano Article",
          text: "First sentence. Second sentence.",
          truncated: false,
          media: null,
        },
      })),
    });

    expect(harness.fetchImpl).not.toHaveBeenCalled();
    expect(harness.sent[0]).toMatchObject({
      type: "run:snapshot",
      run: { url, model: "Browser", slides: false },
      browserAi: { text: "First sentence. Second sentence." },
    });
  });

  it("starts daemon slides alongside an explicit Gemini Nano summary", async () => {
    const harness = createHarness();

    await harness.summarize({
      reason: "manual",
      loadSettings: vi.fn(async () => ({
        ...defaultSettings,
        token: "token",
        summaryRuntime: "daemon",
        model: "browser/gemini-nano",
        autoSummarize: true,
        slidesEnabled: true,
        slideRuntime: "daemon",
      })),
      extractYouTubeTranscript: vi.fn(async () => ({
        ok: true as const,
        url: youtubeUrl,
        text: "Caption transcript.",
        transcriptTimedText: "[0:00] Caption transcript.",
        truncated: false,
        durationSeconds: 42,
      })),
    });

    expect(harness.sent).toEqual([
      expect.objectContaining({
        type: "run:snapshot",
        run: expect.objectContaining({
          url: youtubeUrl,
          model: "Browser",
          slides: true,
        }),
      }),
      {
        type: "slides:run",
        ok: true,
        runId: "summary-with-slides",
        url: youtubeUrl,
      },
    ]);
    expect(harness.fetchImpl).toHaveBeenCalledOnce();
    const [, init] = harness.fetchImpl.mock.calls[0];
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    expect(body).toMatchObject({
      url: youtubeUrl,
      mode: "url",
      model: "auto",
      slides: true,
      timestamps: true,
    });
  });

  it("starts daemon slides alongside a direct provider summary", async () => {
    const harness = createHarness();
    const encoder = new TextEncoder();
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("https://api.openai.com/")) {
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  'data: {"type":"response.output_text.delta","delta":"Direct summary."}\n\ndata: {"type":"response.completed"}\n\n',
                ),
              );
              controller.enqueue(encoder.encode("data: [DONE]\n\n"));
              controller.close();
            },
          }),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(
        JSON.stringify({ ok: true, id: body.slides ? "direct-slides" : "summary" }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    await harness.summarize({
      reason: "manual",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      loadSettings: vi.fn(async () => ({
        ...defaultSettings,
        token: "token",
        summaryRuntime: "direct",
        model: "auto",
        provider: "openai",
        providerApiKeys: {
          ...defaultSettings.providerApiKeys,
          openai: "openai-key",
        },
        autoSummarize: true,
        slidesEnabled: true,
        slideRuntime: "daemon",
      })),
      extractYouTubeTranscript: vi.fn(async () => ({
        ok: true as const,
        url: youtubeUrl,
        text: "Caption transcript.",
        transcriptTimedText: "[0:00] Caption transcript.",
        truncated: false,
        durationSeconds: 42,
      })),
    });

    expect(harness.sent).toEqual([
      expect.objectContaining({
        type: "run:snapshot",
        run: expect.objectContaining({
          url: youtubeUrl,
          model: "OpenAI · gpt-6-luna",
          slides: true,
        }),
        markdown: "Direct summary.",
      }),
      {
        type: "slides:run",
        ok: true,
        runId: "direct-slides",
        url: youtubeUrl,
      },
    ]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const daemonCall = fetchImpl.mock.calls.find(([input]) =>
      String(input).startsWith("http://127.0.0.1:8787/"),
    );
    expect(daemonCall).toBeDefined();
    const daemonBody = JSON.parse(String(daemonCall?.[1]?.body ?? "{}")) as Record<string, unknown>;
    expect(daemonBody).toMatchObject({
      model: "auto",
      mode: "url",
      slides: true,
      timestamps: true,
    });
  });

  it("keeps a Direct provider on 127.0.0.1 off the daemon bridge", async () => {
    const harness = createHarness();
    const url = "https://example.com/article";
    const encoder = new TextEncoder();
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(
                encoder.encode('data: {"choices":[{"delta":{"content":"Local summary."}}]}\n\n'),
              );
              controller.enqueue(encoder.encode("data: [DONE]\n\n"));
              controller.close();
            },
          }),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        ),
    );
    const daemonFetchImpl = vi.fn(async () => {
      throw new Error("daemon bridge must not handle Direct provider requests");
    });

    await harness.summarize({
      reason: "manual",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      daemonFetchImpl: daemonFetchImpl as unknown as typeof fetch,
      loadSettings: vi.fn(async () => ({
        ...defaultSettings,
        token: "",
        summaryRuntime: "direct",
        model: "auto",
        provider: "ollama",
        providerBaseUrls: { ollama: "http://127.0.0.1:11434/v1" },
        autoSummarize: true,
        slidesEnabled: false,
        slideRuntime: "browser",
      })),
      getActiveTab: vi.fn(async () => ({ id: 7, windowId: 1, url, title: "Article" })),
      extractFromTab: vi.fn(async () => ({
        ok: true,
        data: {
          ok: true,
          url,
          title: "Article",
          text: "Article body.",
          truncated: false,
          media: null,
        },
      })),
    });

    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe("http://127.0.0.1:11434/v1/chat/completions");
    expect(daemonFetchImpl).not.toHaveBeenCalled();
    expect(harness.sent[0]).toMatchObject({
      type: "run:snapshot",
      markdown: "Local summary.",
      run: { model: "Ollama · llama3.2" },
    });
  });

  it("does not probe an unreachable daemon in browser runtime", async () => {
    const harness = createHarness();
    const url = "https://example.com/article";
    const sendStatus = vi.fn();
    const fetchImpl = vi.fn(async () => {
      throw new Error("Failed to fetch");
    });

    await harness.summarize({
      reason: "manual",
      sendStatus,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      isDaemonUnreachableError: () => true,
      loadSettings: vi.fn(async () => ({
        ...defaultSettings,
        token: "token",
        autoSummarize: true,
        slidesEnabled: false,
        slideRuntime: "browser",
      })),
      getActiveTab: vi.fn(async () => ({
        id: 7,
        windowId: 1,
        url,
        title: "Browser Article",
      })),
      extractFromTab: vi.fn(async () => ({
        ok: true,
        data: {
          ok: true,
          url,
          title: "Browser Article",
          text: "First sentence. Second sentence.",
          truncated: false,
          media: null,
        },
      })),
    });

    expect(harness.sent).toHaveLength(1);
    expect(harness.sent[0]).toMatchObject({
      type: "run:snapshot",
      run: { url, model: "Browser", slides: false },
      markdown: expect.stringContaining("First sentence\\."),
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(harness.session.daemonRecovery.recordFailure).not.toHaveBeenCalled();
    expect(sendStatus).toHaveBeenLastCalledWith("");
  });

  it("does not probe a stale daemon token in browser runtime", async () => {
    const harness = createHarness();
    const url = "https://example.com/article";
    const fetchImpl = vi.fn(async () => ({
      ok: false,
      status: 401,
      statusText: "Unauthorized",
      json: async () => ({ ok: false, error: "Unauthorized" }),
    }));

    await harness.summarize({
      reason: "manual",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      isDaemonUnreachableError: () => false,
      loadSettings: vi.fn(async () => ({
        ...defaultSettings,
        token: "stale-token",
        autoSummarize: true,
        slidesEnabled: false,
        slideRuntime: "browser",
      })),
      getActiveTab: vi.fn(async () => ({
        id: 7,
        windowId: 1,
        url,
        title: "Browser Article",
      })),
      extractFromTab: vi.fn(async () => ({
        ok: true,
        data: {
          ok: true,
          url,
          title: "Browser Article",
          text: "First sentence. Second sentence.",
          truncated: false,
          media: null,
        },
      })),
    });

    expect(harness.sent).toHaveLength(1);
    expect(harness.sent[0]).toMatchObject({
      type: "run:snapshot",
      run: { url, model: "Browser", slides: false },
      markdown: expect.stringContaining("First sentence\\."),
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(harness.session.daemonRecovery.recordFailure).not.toHaveBeenCalled();
  });

  it("reports browser media transcription failures instead of summarizing descriptions", async () => {
    const harness = createHarness();

    await harness.summarize({
      reason: "manual",
      loadSettings: vi.fn(async () => ({
        ...defaultSettings,
        token: "",
        autoSummarize: true,
        slidesEnabled: false,
        slideRuntime: "browser",
      })),
      extractFromTab: vi.fn(async () => ({
        ok: true,
        data: {
          ok: true,
          url: youtubeUrl,
          title: "YouTube",
          text: "Video description without captions.",
          truncated: false,
          media: { hasVideo: true, hasAudio: true, hasCaptions: false },
        },
      })),
      transcribeYouTubeLocally: vi.fn(async () => ({
        ok: false as const,
        error: "decoder unavailable",
      })),
    });

    expect(harness.fetchImpl).not.toHaveBeenCalled();
    expect(harness.sent).toEqual([
      {
        type: "run:error",
        message:
          "Could not transcribe this media in standalone mode: decoder unavailable. Switch Runtime to Daemon for broader media support.",
        localized: message("error.standalone", { kind: "failed", error: "decoder unavailable" }),
      },
    ]);
    expect(harness.session.lastSummarizedUrl).toBeNull();
  });

  it("summarizes usable text-first preferred URLs when no local media is available", async () => {
    const harness = createHarness();
    const url = "https://x.com/example/status/1234567890123456789";

    await harness.summarize({
      reason: "manual",
      loadSettings: vi.fn(async () => ({
        ...defaultSettings,
        token: "",
        autoSummarize: true,
        slidesEnabled: false,
        slideRuntime: "browser",
      })),
      getActiveTab: vi.fn(async () => ({
        id: 7,
        windowId: 1,
        url,
        title: "Post",
      })),
      extractFromTab: vi.fn(async () => ({
        ok: true,
        data: {
          ok: true,
          url,
          title: "Post",
          text: "Useful post text without fetchable media.",
          truncated: false,
          media: null,
        },
      })),
      transcribeMediaLocally: vi.fn(async () => ({
        ok: false as const,
        error: "No fetchable media source.",
      })),
    });

    expect(harness.fetchImpl).not.toHaveBeenCalled();
    expect(harness.sent[0]).toMatchObject({
      type: "run:snapshot",
      run: { url, model: "Browser", slides: false },
      markdown: expect.stringContaining("Useful post text without fetchable media\\."),
    });
  });

  it("reports empty browser page extraction instead of caching a fake summary", async () => {
    const harness = createHarness();
    const url = "https://example.com/empty";

    await harness.summarize({
      reason: "manual",
      loadSettings: vi.fn(async () => ({
        ...defaultSettings,
        token: "",
        autoSummarize: true,
        slidesEnabled: false,
        slideRuntime: "browser",
      })),
      getActiveTab: vi.fn(async () => ({
        id: 7,
        windowId: 1,
        url,
        title: "Empty",
      })),
      extractFromTab: vi.fn(async () => ({
        ok: false,
        error: "blocked",
      })),
    });

    expect(harness.sent).toEqual([
      {
        type: "run:error",
        message:
          "No readable text was available in standalone mode. Reload the page or switch Runtime to Daemon for URL extraction.",
        localized: message("error.standalone", { kind: "noText", error: "" }),
      },
    ]);
    expect(harness.session.lastSummarizedUrl).toBeNull();
  });
});
