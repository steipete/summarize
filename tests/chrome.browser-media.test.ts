import { afterEach, describe, expect, it, vi } from "vitest";
import {
  browserMediaCanvasToDataUrl,
  extractBrowserMediaFrames,
  extractBrowserMediaFramesInDocument,
  fetchBrowserMediaWithLimit,
  isBrowserMediaUrl,
} from "../apps/chrome-extension/src/entrypoints/background/browser-media";
import { BrowserPcmAccumulator } from "../apps/chrome-extension/src/entrypoints/background/browser-media-audio";

const originalChrome = globalThis.chrome;

describe("chrome browser media decoding", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(globalThis, "chrome", {
      configurable: true,
      value: originalChrome,
    });
  });

  it("accepts only fetchable HTTP media URLs", async () => {
    expect(isBrowserMediaUrl("https://example.com/video.mp4")).toBe(true);
    expect(isBrowserMediaUrl("http://example.com/video.mp4")).toBe(true);
    expect(isBrowserMediaUrl("http://127.0.0.1/video.mp4")).toBe(false);
    expect(isBrowserMediaUrl("http://10.0.0.1/video.mp4")).toBe(false);
    expect(isBrowserMediaUrl("blob:https://example.com/id")).toBe(false);
    expect(isBrowserMediaUrl("not a URL")).toBe(false);

    const fetchImpl = vi.fn();
    await expect(
      extractBrowserMediaFramesInDocument({
        mediaUrl: "https://example.com/video.mp4",
        timestamps: [],
        fetchImpl,
      }),
    ).resolves.toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(
      extractBrowserMediaFramesInDocument({
        mediaUrl: "file:///tmp/video.mp4",
        timestamps: [1],
        fetchImpl,
      }),
    ).rejects.toThrow("fetchable HTTP media URL");
  });

  it("preserves compliant ranged responses regardless of total media size", async () => {
    const response = new Response(new Uint8Array([1, 2, 3]), {
      status: 206,
      headers: {
        "content-length": "3",
        "content-range": "bytes 0-2/999999999",
      },
    });
    const fetchImpl = vi.fn(async () => response);

    const guarded = await fetchBrowserMediaWithLimit(
      fetchImpl as unknown as typeof fetch,
      "https://example.com/video.mp4",
      { headers: { Range: "bytes=0-" } },
      2,
    );
    expect(guarded.status).toBe(206);
    expect(guarded.headers.get("content-range")).toBe("bytes 0-2/999999999");
    expect(new Uint8Array(await guarded.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  it.each([200, 206])("keeps the redirected playlist base for HTTP %i", async (status) => {
    const url = "https://cdn.example.com/media/index.m3u8";
    const response = new Response("#EXTM3U", { status });
    Object.defineProperties(response, {
      url: { value: url },
      redirected: { value: true },
    });
    const guarded = await fetchBrowserMediaWithLimit(
      async () => response,
      "https://example.com/start",
    );
    expect(guarded.redirected).toBe(true);
    expect(guarded.url).toBe(url);
    expect(await guarded.text()).toBe("#EXTM3U");
  });

  it("rejects oversized full responses before MediaBunny sees them", async () => {
    const cancel = vi.fn(async () => {});
    const response = {
      body: { cancel },
      headers: new Headers({ "content-length": "4" }),
      status: 200,
    } as unknown as Response;
    const fetchImpl = vi.fn(async () => response);

    await expect(
      fetchBrowserMediaWithLimit(
        fetchImpl as unknown as typeof fetch,
        "https://example.com/video.mp4",
        undefined,
        3,
      ),
    ).rejects.toThrow("without partial content");
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("bounds streamed full responses with missing or incorrect content lengths", async () => {
    const response = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([1, 2]));
          controller.enqueue(new Uint8Array([3, 4]));
          controller.close();
        },
      }),
      {
        status: 200,
        headers: { "content-length": "2" },
      },
    );
    const fetchImpl = vi.fn(async () => response);
    const guarded = await fetchBrowserMediaWithLimit(
      fetchImpl as unknown as typeof fetch,
      "https://example.com/video.mp4",
      { headers: { Range: "bytes=0-" } },
      3,
    );

    await expect(guarded.arrayBuffer()).rejects.toThrow("streamed more than 3 bytes");
  });

  it("stops a media fetch that never returns a response", async () => {
    let sawAbort = false;
    const fetchImpl = vi.fn((_input: unknown, init?: RequestInit) => {
      init?.signal?.addEventListener("abort", () => {
        sawAbort = true;
      });
      return new Promise(() => {});
    });

    await expect(
      fetchBrowserMediaWithLimit(
        fetchImpl as unknown as typeof fetch,
        "https://example.com/video.mp4",
        undefined,
        undefined,
        30,
      ),
    ).rejects.toThrow("stalled for 30 ms without a response");
    expect(sawAbort).toBe(true);
  }, 1_000);

  it("stops a full response whose next chunk never arrives", async () => {
    const cancel = vi.fn(async () => {});
    const response = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([1]));
        },
        pull() {
          return new Promise(() => {});
        },
        cancel(reason) {
          return cancel(reason);
        },
      }),
      { status: 200 },
    );
    const fetchImpl = vi.fn(async () => response);

    const guarded = await fetchBrowserMediaWithLimit(
      fetchImpl as unknown as typeof fetch,
      "https://example.com/video.mp4",
      undefined,
      undefined,
      30,
    );
    await expect(guarded.arrayBuffer()).rejects.toThrow("stalled for 30 ms without a chunk");
    expect(cancel).toHaveBeenCalled();
  }, 1_000);

  it("stops a ranged response whose body never yields a chunk", async () => {
    const response = new Response(
      new ReadableStream<Uint8Array>({
        pull() {
          return new Promise(() => {});
        },
      }),
      {
        status: 206,
        headers: { "content-range": "bytes 0-2/999999999" },
      },
    );
    const fetchImpl = vi.fn(async () => response);

    const guarded = await fetchBrowserMediaWithLimit(
      fetchImpl as unknown as typeof fetch,
      "https://example.com/video.mp4",
      { headers: { Range: "bytes=0-2" } },
      1,
      30,
    );
    expect(guarded.status).toBe(206);
    await expect(guarded.arrayBuffer()).rejects.toThrow("stalled for 30 ms without a chunk");
  }, 1_000);

  it("honors the caller abort while a media chunk is pending", async () => {
    const controller = new AbortController();
    const response = new Response(
      new ReadableStream<Uint8Array>({
        pull() {
          return new Promise(() => {});
        },
      }),
      { status: 200 },
    );
    const fetchImpl = vi.fn(async () => response);
    const guarded = await fetchBrowserMediaWithLimit(
      fetchImpl as unknown as typeof fetch,
      "https://example.com/video.mp4",
      { signal: controller.signal },
      undefined,
      5_000,
    );
    const pending = guarded.arrayBuffer();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  }, 1_000);

  it("does not fetch when the caller is already aborted", async () => {
    const rejections: unknown[] = [];
    const onUnhandled = (error: unknown) => {
      rejections.push(error);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      const controller = new AbortController();
      controller.abort();
      const fetchImpl = vi.fn(async () => new Response("nope"));
      await expect(
        fetchBrowserMediaWithLimit(
          fetchImpl as unknown as typeof fetch,
          "https://example.com/video.mp4",
          { signal: controller.signal },
        ),
      ).rejects.toMatchObject({ name: "AbortError" });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(rejections).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("does not start a read when the caller is already aborted", async () => {
    const rejections: unknown[] = [];
    const onUnhandled = (error: unknown) => {
      rejections.push(error);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      const controller = new AbortController();
      const response = new Response(
        new ReadableStream<Uint8Array>({
          pull() {
            return new Promise(() => {});
          },
        }),
        { status: 200 },
      );
      const fetchImpl = vi.fn(async () => response);
      const guarded = await fetchBrowserMediaWithLimit(
        fetchImpl as unknown as typeof fetch,
        "https://example.com/video.mp4",
        { signal: controller.signal },
        undefined,
        5_000,
      );
      controller.abort();
      await expect(guarded.arrayBuffer()).rejects.toMatchObject({ name: "AbortError" });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(rejections).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("creates the offscreen document and requests MediaBunny frames", async () => {
    const onStatus = vi.fn();
    const createDocument = vi.fn(async () => {});
    const sendMessage = vi.fn(async () => ({
      ok: true,
      frames: [{ imageUrl: "data:image/jpeg;base64,AQID", timestamp: 1 }],
    }));
    Object.defineProperty(globalThis, "chrome", {
      configurable: true,
      value: {
        offscreen: {
          createDocument,
          hasDocument: vi.fn(async () => false),
          Reason: { WORKERS: "WORKERS" },
        },
        runtime: { sendMessage },
      },
    });

    await expect(
      extractBrowserMediaFrames({
        mediaUrl: "https://example.com/video.mp4",
        timestamps: [1],
        onStatus,
      }),
    ).resolves.toHaveLength(1);
    expect(onStatus).toHaveBeenCalledWith("Preparing browser media decoder...");
    expect(createDocument).toHaveBeenCalledWith(
      expect.objectContaining({ url: "offscreen.html", reasons: ["WORKERS"] }),
    );
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ target: "offscreen", type: "mediabunny:frames" }),
    );
  });

  it("reports unavailable and failed offscreen runtimes", async () => {
    Object.defineProperty(globalThis, "chrome", {
      configurable: true,
      value: { offscreen: {}, runtime: { sendMessage: vi.fn() } },
    });
    await expect(
      extractBrowserMediaFrames({
        mediaUrl: "https://example.com/video.mp4",
        timestamps: [1],
      }),
    ).rejects.toThrow("offscreen documents are unavailable");

    Object.defineProperty(globalThis, "chrome", {
      configurable: true,
      value: {
        offscreen: {
          createDocument: vi.fn(),
          hasDocument: vi.fn(async () => true),
        },
        runtime: { sendMessage: vi.fn(async () => ({ ok: false, error: "decoder failed" })) },
      },
    });
    await expect(
      extractBrowserMediaFrames({
        mediaUrl: "https://example.com/video.mp4",
        timestamps: [1],
      }),
    ).rejects.toThrow("decoder failed");
  });

  it("encodes offscreen-document HTML canvases without the throttled blob callback", async () => {
    const toDataURL = vi.fn(() => "data:image/jpeg;base64,AQID");
    const canvas = { toDataURL } as unknown as HTMLCanvasElement;

    await expect(
      browserMediaCanvasToDataUrl({
        canvas,
        duration: 1,
        timestamp: 0,
      }),
    ).resolves.toBe("data:image/jpeg;base64,AQID");
    expect(toDataURL).toHaveBeenCalledWith("image/jpeg", 0.82);
  });

  it("incrementally downmixes and resamples timestamped PCM", () => {
    const output = new BrowserPcmAccumulator(0.0005, 8_000, 1024);
    output.add({
      duration: 0.0005,
      interleaved: new Float32Array([1, -1, 0.5, 0.5, -0.5, -0.5, 0, 1]),
      numberOfChannels: 2,
      numberOfFrames: 4,
      sampleRate: 8_000,
      timestamp: 0,
    });
    expect(Array.from(output.finish())).toEqual([0, 0.5, -0.5, 0.5]);
  });

  it("trims negative timestamps and bounds decoded PCM growth", () => {
    const output = new BrowserPcmAccumulator(0.00025, 8_000, 32);
    output.add({
      duration: 0.0005,
      interleaved: new Float32Array([1, 2, 3, 4]),
      numberOfChannels: 1,
      numberOfFrames: 4,
      sampleRate: 8_000,
      timestamp: -0.00025,
    });
    expect(Array.from(output.finish())).toEqual([3, 4]);
    expect(
      () => new BrowserPcmAccumulator(1, 8_000, Float32Array.BYTES_PER_ELEMENT * 7_999),
    ).toThrow("too long");
  });

  it("writes later media chunks relative to their own start time", () => {
    const output = new BrowserPcmAccumulator(0.0005, 8_000, 1024, 900);
    output.add({
      duration: 0.0005,
      interleaved: new Float32Array([1, 2, 3, 4]),
      numberOfChannels: 1,
      numberOfFrames: 4,
      sampleRate: 8_000,
      timestamp: 900,
    });
    expect(Array.from(output.finish())).toEqual([1, 2, 3, 4]);
  });
});
