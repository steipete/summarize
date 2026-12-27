import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchYoutubeAndroidVrAudioInPage } from "../apps/chrome-extension/src/entrypoints/background/youtube-media";

const request = {
  apiKey: "api-key",
  originalUrl: "https://www.youtube.com/watch?v=test",
  videoId: "test",
  visitorData: "visitor",
};

describe("in-tab YouTube player request", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("aborts a stalled player response", async () => {
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        const abort = () => reject(Object.assign(new Error("aborted"), { name: "TimeoutError" }));
        if (init?.signal?.aborted) {
          abort();
          return;
        }
        init?.signal?.addEventListener("abort", abort, { once: true });
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchYoutubeAndroidVrAudioInPage({ ...request, timeoutMs: 20 })).rejects.toThrow(
      "aborted",
    );
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/youtubei/v1/player?key=api-key");
    expect(init.credentials).toBe("include");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  }, 1_000);

  it("cancels a failed player body", async () => {
    const cancel = vi.fn(async () => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(new ReadableStream({ cancel }), { status: 503 })),
    );

    await expect(fetchYoutubeAndroidVrAudioInPage(request)).rejects.toThrow(
      "YouTube player request failed (503).",
    );
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("prefers the mp4 audio format from a playable player response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          playabilityStatus: { status: "OK" },
          streamingData: {
            adaptiveFormats: [
              {
                url: "https://rr.example/audio.webm",
                mimeType: "audio/webm",
                bitrate: 20,
              },
              {
                url: "https://rr.example/audio.m4a",
                mimeType: "audio/mp4",
                bitrate: 5,
                contentLength: "1200",
              },
            ],
          },
        }),
      ),
    );

    await expect(fetchYoutubeAndroidVrAudioInPage(request)).resolves.toEqual({
      url: "https://rr.example/audio.m4a",
      mimeType: "audio/mp4",
      contentLength: 1200,
      resolver: "android-vr",
    });
  });
});
