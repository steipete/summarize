import { afterEach, describe, expect, it, vi } from "vitest";
import type { BrowserYoutubeMediaContext } from "../apps/chrome-extension/src/entrypoints/background/youtube-media";
import { downloadYoutubeAudio } from "../apps/chrome-extension/src/entrypoints/offscreen/youtube-audio";

function contextWithoutLength(): BrowserYoutubeMediaContext {
  return {
    apiKey: "api-key",
    directAudio: {
      contentLength: null,
      mimeType: "audio/mp4",
      resolver: "player",
      url: "https://player.example/audio.m4a",
    },
    durationSeconds: 60,
    sabr: null,
    title: "Test video",
    url: "https://www.youtube.com/watch?v=test",
    videoId: "test",
    visitorData: null,
  } as BrowserYoutubeMediaContext;
}

describe("YouTube direct audio download inactivity", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("does not wait for an HTTP error body to acknowledge cancellation", async () => {
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    vi.stubGlobal(
      "fetch",
      async () => new Response(new ReadableStream({ cancel }), { status: 503 }),
    );
    await expect(
      downloadYoutubeAudio({ context: contextWithoutLength(), capturedSabr: null }),
    ).rejects.toThrow("503");
    expect(cancel).toHaveBeenCalledOnce();
  }, 1_000);

  it("retains audio bytes that arrive over multiple idle intervals", async () => {
    vi.useFakeTimers();
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        source = controller;
      },
    });
    vi.stubGlobal("fetch", async () => new Response(body));
    const audio = downloadYoutubeAudio({
      context: contextWithoutLength(),
      capturedSabr: null,
      fetchTimeoutMs: 100,
    });
    for (const byte of [1, 2, 3]) {
      await vi.advanceTimersByTimeAsync(80);
      source.enqueue(Uint8Array.of(byte));
    }
    source.close();
    expect((await audio).bytes).toEqual(Uint8Array.of(1, 2, 3));
  });

  it("aborts a download that omits content length", async () => {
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

    await expect(
      downloadYoutubeAudio({
        context: contextWithoutLength(),
        capturedSabr: null,
        fetchTimeoutMs: 20,
      }),
    ).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalled();
  });

  it("cancels an oversized body before throwing", async () => {
    const cancel = vi.fn(async () => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(new ReadableStream({ cancel }), {
            headers: { "content-length": "999999999999" },
          }),
      ),
    );

    await expect(
      downloadYoutubeAudio({
        context: contextWithoutLength(),
        capturedSabr: null,
      }),
    ).rejects.toThrow("too large");
    expect(cancel).toHaveBeenCalled();
  });
});
