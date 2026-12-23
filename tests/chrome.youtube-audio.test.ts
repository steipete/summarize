import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserYoutubeMediaContext } from "../apps/chrome-extension/src/entrypoints/background/youtube-media";

const mocks = vi.hoisted(() => ({
  resolveYoutubeAudioWithAndroidVr: vi.fn(),
}));

vi.mock("@steipete/summarize-core/content/youtube", () => ({
  resolveYoutubeAudioWithAndroidVr: mocks.resolveYoutubeAudioWithAndroidVr,
}));

import {
  downloadYoutubeBytesWithRanges,
  resolveYoutubeDirectAudio,
  youtubeFallbackError,
} from "../apps/chrome-extension/src/entrypoints/offscreen/youtube-audio";

describe("Chrome YouTube audio fallback", () => {
  it("preserves both failures without exposing a signed media URL", () => {
    const error = youtubeFallbackError(
      new Error("Error fetching https://media.example/audio?signature=example 403 Forbidden"),
      new Error("Stream stalled"),
    );
    expect(error.message).toContain("403 Forbidden");
    expect(error.message).toContain("Stream stalled");
    expect(error.message).not.toContain("signature");
  });
  beforeEach(() => {
    mocks.resolveYoutubeAudioWithAndroidVr.mockReset();
  });

  it.each([200, 206])(
    "accepts a complete range with HTTP %i and checks its length",
    async (status) => {
      const fetchImpl = vi.fn(async () => new Response(Uint8Array.of(1, 2, 3), { status }));
      const url = "https://media.example/audio.mp4";
      expect(await downloadYoutubeBytesWithRanges({ url, contentLength: 3, fetchImpl })).toEqual(
        Uint8Array.of(1, 2, 3),
      );
      expect(fetchImpl).toHaveBeenCalledWith(
        url,
        expect.objectContaining({ credentials: "omit", headers: { Range: "bytes=0-2" } }),
      );
    },
  );

  it("retries a short range and reports the final byte count", async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = vi.fn(async () => new Response(Uint8Array.of(1), { status: 206 }));
      const request = downloadYoutubeBytesWithRanges({
        url: "https://media.example/audio.mp4",
        contentLength: 2,
        fetchImpl,
      });
      const rejection = expect(request).rejects.toThrow(
        "YouTube ranged audio download failed for bytes 0-1: expected 2 bytes, received 1",
      );
      await vi.advanceTimersByTimeAsync(500);
      await rejection;
      expect(fetchImpl).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses active player audio before making another resolver request", async () => {
    await expect(resolveYoutubeDirectAudio(createContext())).resolves.toMatchObject({
      mediaSource: "player",
      url: "https://player.example/audio.m4a",
    });
    expect(mocks.resolveYoutubeAudioWithAndroidVr).not.toHaveBeenCalled();
  });

  it("refreshes through Android VR after active player audio fails", async () => {
    mocks.resolveYoutubeAudioWithAndroidVr.mockResolvedValue({
      contentLength: 456,
      mimeType: "audio/webm",
      resolver: "android-vr",
      url: "https://android-vr.example/audio.webm",
    });

    await expect(
      resolveYoutubeDirectAudio(createContext(), { ignoreContextDirect: true }),
    ).resolves.toEqual({
      contentLength: 456,
      mediaSource: "android-vr",
      mimeType: "audio/webm",
      url: "https://android-vr.example/audio.webm",
    });
    expect(mocks.resolveYoutubeAudioWithAndroidVr).toHaveBeenCalledOnce();
  });
});

function createContext(): BrowserYoutubeMediaContext {
  return {
    apiKey: "api-key",
    directAudio: {
      contentLength: 123,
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
  };
}
