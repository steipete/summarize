import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchBrowserMediaWithLimit } from "../apps/chrome-extension/src/entrypoints/background/browser-media";
import { downloadYoutubeBytesWithRanges } from "../apps/chrome-extension/src/entrypoints/offscreen/youtube-audio";
import {
  downloadCappedBytes,
  downloadToFile,
} from "../packages/core/src/content/transcript/providers/podcast/media-download.js";
import { loadRemoteAsset } from "../src/content/asset.js";

const url = "https://example.com/audio.mp4";

function download(status: number) {
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      stream = controller;
    },
    cancel,
  });
  const fetchImpl = vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(body, { status, headers: { "content-type": "audio/mp4" } }),
  );
  return { body, cancel, fetchImpl, stream };
}

describe("download inactivity", () => {
  afterEach(() => vi.useRealTimers());

  it.each([200, 206])("allows an active HTTP %i stream to outlast its timeout", async (status) => {
    vi.useFakeTimers();
    const { body, fetchImpl, stream } = download(status);
    const response = await fetchBrowserMediaWithLimit(fetchImpl, url, undefined, 3, 100);
    const bytes = response.arrayBuffer();
    for (const byte of [1, 2, 3]) {
      await vi.advanceTimersByTimeAsync(80);
      stream.enqueue(Uint8Array.of(byte));
    }
    stream.close();
    expect(new Uint8Array(await bytes)).toEqual(Uint8Array.of(1, 2, 3));
    expect(body.locked).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ignores empty chunks and does not wait for a stuck cancellation", async () => {
    vi.useFakeTimers();
    const { fetchImpl, cancel, stream } = download(206);
    cancel.mockImplementation(() => new Promise(() => {}));
    const response = await fetchBrowserMediaWithLimit(fetchImpl, url, undefined, 1, 100);
    const rejected = expect(response.arrayBuffer()).rejects.toMatchObject({
      name: "BrowserMediaLimitError",
    });
    await vi.advanceTimersByTimeAsync(80);
    stream.enqueue(new Uint8Array());
    await vi.advanceTimersByTimeAsync(20);
    expect(cancel).toHaveBeenCalledOnce();
    await rejected;
    expect(fetchImpl.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it("inherits cancellation from a Request and never starts an aborted fetch", async () => {
    const { fetchImpl } = download(200);
    const controller = new AbortController();
    controller.abort(new Error("disposed"));
    await expect(
      fetchBrowserMediaWithLimit(fetchImpl, new Request(url, { signal: controller.signal })),
    ).rejects.toThrow("disposed");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("cancels late headers when the transport ignores the request signal", async () => {
    vi.useFakeTimers();
    const { body, cancel } = download(200);
    let respond!: (response: Response) => void;
    const pending = fetchBrowserMediaWithLimit(
      () =>
        new Promise<Response>((resolve) => {
          respond = resolve;
        }),
      url,
      undefined,
      1,
      100,
    );
    const rejected = expect(pending).rejects.toMatchObject({ name: "BrowserMediaLimitError" });
    await vi.advanceTimersByTimeAsync(100);
    await rejected;
    respond(new Response(body));
    await vi.advanceTimersByTimeAsync(0);
    expect(cancel).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops a pending read when the decoder cancels, without timing out a paused decoder", async () => {
    vi.useFakeTimers();
    const { fetchImpl, cancel, body } = download(200);
    const response = await fetchBrowserMediaWithLimit(fetchImpl, url, undefined, 3, 100);
    await vi.advanceTimersByTimeAsync(200);
    expect(cancel).not.toHaveBeenCalled();
    const reader = response.body!.getReader();
    const pending = reader.read();
    await vi.advanceTimersByTimeAsync(20);
    await reader.cancel("disposed");
    expect(await pending).toMatchObject({ done: true });
    expect(cancel).toHaveBeenCalledExactlyOnceWith("disposed");
    expect(body.locked).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels the podcast response if the destination cannot be opened", async () => {
    const { fetchImpl, cancel } = download(200);
    const dir = await mkdtemp(join(tmpdir(), "podcast-open-"));
    try {
      await expect(
        downloadToFile(fetchImpl, url, join(dir, "missing", "file.mp3")),
      ).rejects.toMatchObject({ code: "ENOENT" });
      expect(cancel).toHaveBeenCalledOnce();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.each(["podcast", "attachment", "YouTube"])("aborts stalled %s reads", async (kind) => {
    vi.useFakeTimers();
    const { fetchImpl, cancel } = download(kind === "YouTube" ? 206 : 200);
    const pending =
      kind === "podcast"
        ? downloadCappedBytes(fetchImpl, url, 3)
        : kind === "attachment"
          ? loadRemoteAsset({ fetchImpl, url, timeoutMs: 100 })
          : downloadYoutubeBytesWithRanges({ fetchImpl, url, contentLength: 3 });
    const rejected = expect(pending).rejects.toThrow(/timed out|stalled|abort/i);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(cancel).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledOnce();
    await rejected;
  });
});
