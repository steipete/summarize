import { afterEach, describe, expect, it, vi } from "vitest";
import {
  chooseBrowserSlideTimestamps,
  takeBrowserSlidesPayload,
  runBrowserSlidesForTab,
} from "../apps/chrome-extension/src/entrypoints/background/browser-slides";

const tab = { id: 7, url: "https://example.com/video" };
function stubCapture(nextTab = tab) {
  const query = vi.fn().mockResolvedValueOnce([tab]).mockResolvedValue([nextTab]);
  const captureVisibleTab = vi.fn(async () => "data:image/png;base64,abc");
  vi.stubGlobal("chrome", { tabs: { query, captureVisibleTab } });
  return captureVisibleTab;
}

function preparedFrame() {
  return {
    ok: true as const,
    data: {
      ok: true as const,
      url: tab.url,
      title: "Video",
      durationSeconds: 6,
      currentTimeSeconds: 3,
      rect: { x: 0, y: 0, width: 640, height: 360 },
      devicePixelRatio: 1,
    },
  };
}

describe("chrome browser slide capture", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("samples long videos through the final segment", () => {
    for (const durationSeconds of [4203, 1787]) {
      const timestamps = chooseBrowserSlideTimestamps(durationSeconds);

      expect(timestamps).toHaveLength(6);
      expect(timestamps[0]).toBeCloseTo(0.4, 5);
      expect(timestamps.at(-1)).toBeCloseTo(durationSeconds - 0.4, 5);
      for (let index = 1; index < timestamps.length; index += 1) {
        expect(timestamps[index]).toBeGreaterThan(timestamps[index - 1]);
      }
    }
  });

  it("captures the current frame without seek setup or restore", async () => {
    const captureVisibleTab = stubCapture();
    vi.stubGlobal("fetch", async () => ({ blob: async () => new Blob(["image"]) }));
    vi.stubGlobal("createImageBitmap", async () => ({ width: 640, height: 360 }));
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext() {
          return { drawImage: vi.fn() };
        }
        async convertToBlob() {
          return new Blob(["thumb"], { type: "image/jpeg" });
        }
      },
    );
    const beginFrameCapture = vi.fn();
    const prepareFrame = vi.fn();
    const prepareCurrentFrame = vi.fn(async () => preparedFrame());
    const restoreFrame = vi.fn(async () => ({ ok: true as const }));

    const result = await runBrowserSlidesForTab({
      tab,
      windowId: 1,
      captureMode: "current",
      beginFrameCapture,
      prepareFrame,
      prepareCurrentFrame,
      restoreFrame,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.slides.slides).toHaveLength(1);
      expect(result.slides.slides[0]?.timestamp).toBe(3);
    }
    expect(beginFrameCapture).not.toHaveBeenCalled();
    expect(captureVisibleTab).toHaveBeenCalledWith(1, { format: "png" });
    expect(prepareFrame).not.toHaveBeenCalled();
    expect(prepareCurrentFrame).toHaveBeenCalledWith(7);
    expect(restoreFrame).not.toHaveBeenCalled();
  });

  it("prefers MediaBunny for a fetchable video", async () => {
    const captureVisibleTab = stubCapture();
    const extractFramesWithMediaBunny = vi.fn(async () => [
      { imageUrl: "data:image/jpeg;base64,AQID", timestamp: 0.4 },
      { imageUrl: "data:image/jpeg;base64,BAUG", timestamp: 3.6 },
    ]);
    const beginFrameCapture = vi.fn();

    const result = await runBrowserSlidesForTab({
      tab,
      windowId: 1,
      beginFrameCapture,
      prepareFrame: vi.fn(),
      getMediaInfo: vi.fn(async () => ({
        ok: true as const,
        currentTimeSeconds: 1,
        durationSeconds: 4,
        mediaSrc: "https://cdn.example.com/video.mp4",
        title: "Video",
        url: "https://example.com/video",
      })),
      extractFramesWithMediaBunny,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.slides.sourceKind).toBe("browser-mediabunny");
      expect(result.slides.slides).toHaveLength(2);
    }
    expect(extractFramesWithMediaBunny).toHaveBeenCalledWith(
      expect.objectContaining({
        mediaUrl: "https://cdn.example.com/video.mp4",
        timestamps: [0.4, 3.6],
      }),
    );
    expect(beginFrameCapture).not.toHaveBeenCalled();
    expect(captureVisibleTab).not.toHaveBeenCalled();
  });

  it("keeps the eight newest runs and expires them after five minutes", async () => {
    vi.useFakeTimers();
    stubCapture();
    const ids: string[] = [];
    for (let index = 0; index < 9; index++) {
      vi.advanceTimersByTime(1);
      const result = await runBrowserSlidesForTab({
        tab,
        windowId: 1,
        prepareFrame: vi.fn(),
        getMediaInfo: async () => ({
          ok: true,
          currentTimeSeconds: 1,
          durationSeconds: 2,
          mediaSrc: "https://example.com/video.mp4",
          url: tab.url,
          title: "Video",
        }),
        extractFramesWithMediaBunny: async () => [
          { timestamp: 1, imageUrl: "data:image/jpeg;base64,AQID" },
        ],
      });
      if (!result.ok) throw new Error(result.error);
      ids.push(result.runId);
    }
    expect(takeBrowserSlidesPayload(ids[0])).toBeNull();
    for (const id of ids.slice(1)) expect(takeBrowserSlidesPayload(id)?.sourceId).toBe(id);
    vi.advanceTimersByTime(5 * 60 * 1000);
    expect(takeBrowserSlidesPayload(ids[8])).toBeNull();
  });

  it.each([
    { id: 9, url: tab.url },
    { id: 7, url: "https://example.com/other" },
  ])("cancels capture and restores the frame after switching to $id at $url", async (nextTab) => {
    const captureVisibleTab = stubCapture(nextTab);
    const restoreFrame = vi.fn(async () => ({ ok: true as const }));
    const result = await runBrowserSlidesForTab({
      tab,
      windowId: 1,
      maxSlides: 1,
      prepareFrame: async () => preparedFrame(),
      restoreFrame,
    });
    expect(result).toEqual({
      ok: false,
      error: "Slide capture cancelled because the active tab changed.",
    });
    expect(captureVisibleTab).not.toHaveBeenCalled();
    expect(restoreFrame).toHaveBeenCalledWith(7, null);
  });
});
