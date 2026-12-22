import { promises as fs, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { resolveApplePodcastEpisodeFromItunesLookup } from "../packages/core/src/content/transcript/providers/podcast/itunes.js";
import {
  downloadCappedBytes,
  downloadToFile,
  filenameFromUrl,
  normalizeHeaderType,
  parseContentLength,
  parseContentRange,
  probeRemoteMedia,
} from "../packages/core/src/content/transcript/providers/podcast/media-download.js";
import {
  extractEnclosureForEpisode,
  extractItemDurationSeconds,
} from "../packages/core/src/content/transcript/providers/podcast/rss-feed.js";
import { looksLikeBlockedHtml } from "../packages/core/src/content/transcript/providers/podcast/spotify.js";

describe("podcast transcript provider - helper branches", () => {
  it.each([
    ["1", "older"],
    [null, "latest"],
    ["missing", "latest"],
  ])(
    "uses the requested iTunes episode or the first newest entry for %s",
    async (episodeId, expected) => {
      const results = ["invalid", "2024-01-01", "2025-01-01", "2025-01-01"].map(
        (releaseDate, trackId) => ({
          wrapperType: "podcastEpisode",
          trackId,
          releaseDate,
          trackName: ["undated", "older", "latest", "tied"][trackId],
          previewUrl: "https://example.com/preview.mp3",
        }),
      );
      const episode = await resolveApplePodcastEpisodeFromItunesLookup({
        fetchImpl: vi.fn(async () => Response.json({ results })),
        showId: "42",
        episodeId,
      });
      expect(episode?.episodeTitle).toBe(expected);
      expect(episode?.episodeUrl).toBe("https://example.com/preview.mp3");
    },
  );

  it("parses and normalizes headers", () => {
    expect(normalizeHeaderType(null)).toBeNull();
    expect(normalizeHeaderType("   ")).toBeNull();
    expect(normalizeHeaderType("Audio/MPEG; charset=utf-8")).toBe("audio/mpeg");

    expect(parseContentLength(null)).toBeNull();
    expect(parseContentLength("0")).toBeNull();
    expect(parseContentLength("12.3")).toBe(12);
    expect(parseContentLength("123")).toBe(123);
    expect(parseContentLength("NaN")).toBeNull();

    expect(parseContentRange(null)).toBeNull();
    expect(parseContentRange("bytes 0-2/6")).toEqual({ start: 0, end: 2, total: 6 });
    expect(parseContentRange("bytes 0-2/*")).toBeNull();
    expect(parseContentRange("items 0-2/6")).toBeNull();
  });

  it("extracts filenames from URLs (including invalid URLs)", () => {
    expect(filenameFromUrl("https://example.com/path/episode.mp3")).toBe("episode.mp3");
    expect(filenameFromUrl("https://example.com/path/")).toBeNull();
    expect(filenameFromUrl("not a url")).toBeNull();
  });

  it("detects blocked HTML (but treats __NEXT_DATA__ as not blocked)", () => {
    expect(looksLikeBlockedHtml("<html><body>captcha</body></html>")).toBe(true);
    expect(
      looksLikeBlockedHtml('<script id="__NEXT_DATA__">{"ok":true}</script><body>captcha</body>'),
    ).toBe(false);
  });

  it("parses iTunes durations and rejects invalid clock fields", () => {
    const item = (duration: string) =>
      `<item><title>Ep</title><itunes:duration>${duration}</itunes:duration><enclosure url="https://example.com/ep.mp3" type="audio/mpeg"/></item>`;

    expect(extractItemDurationSeconds(item("44"))).toBe(44);
    expect(extractItemDurationSeconds(item("1:02"))).toBe(62);
    expect(extractItemDurationSeconds(item("01:02:03"))).toBe(3723);
    expect(extractItemDurationSeconds(item("<![CDATA[75:03]]>"))).toBe(4503);
    expect(extractItemDurationSeconds(item("00:00"))).toBeNull();
    expect(extractItemDurationSeconds(item("1::02"))).toBeNull();
    expect(extractItemDurationSeconds(item("1:99"))).toBeNull();
    expect(extractItemDurationSeconds(item("1:02:60"))).toBeNull();
    expect(extractItemDurationSeconds(item("1:60:00"))).toBeNull();
    expect(extractItemDurationSeconds(item("1.5:02"))).toBeNull();
    expect(extractItemDurationSeconds(item("1e3"))).toBeNull();
    expect(extractItemDurationSeconds(item("0x10"))).toBeNull();
    expect(extractItemDurationSeconds(item("nope"))).toBeNull();
  });

  it("finds matching RSS enclosure by normalized title", () => {
    const feed = `
<rss><channel>
  <item>
    <title><![CDATA[Hello – World]]></title>
    <itunes:duration>1:02</itunes:duration>
    <enclosure url="https://example.com/ep.mp3?x=1&amp;y=2" type="audio/mpeg"/>
  </item>
</channel></rss>`.trim();

    const match = extractEnclosureForEpisode(feed, "Hello - World");
    expect(match).toEqual({
      enclosureUrl: "https://example.com/ep.mp3?x=1&amp;y=2",
      durationSeconds: 62,
    });
    expect(extractEnclosureForEpisode(feed, "Other")).toBeNull();
  });

  it("probeRemoteMedia returns best-effort defaults on HEAD failure (including invalid URL)", async () => {
    const okFetch = vi.fn(async () => {
      return new Response(null, {
        status: 200,
        headers: { "content-length": "2048", "content-type": "audio/mpeg; charset=utf-8" },
      });
    });
    const ok = await probeRemoteMedia(
      okFetch as unknown as typeof fetch,
      "https://example.com/ep.mp3",
    );
    expect(ok.contentLength).toBe(2048);
    expect(ok.mediaType).toBe("audio/mpeg");
    expect(ok.filename).toBe("ep.mp3");

    const throwingFetch = vi.fn(async () => {
      throw new Error("no head");
    });
    const fallback = await probeRemoteMedia(
      throwingFetch as unknown as typeof fetch,
      "https://example.com/ep.mp3",
    );
    expect(fallback.contentLength).toBeNull();
    expect(fallback.mediaType).toBeNull();
    expect(fallback.filename).toBe("ep.mp3");

    const invalid = await probeRemoteMedia(throwingFetch as unknown as typeof fetch, "not a url");
    expect(invalid.filename).toBeNull();
  });

  it("cancels a prefix-only download before another read", async () => {
    const cancel = vi.fn();
    const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
      if (pull.mock.calls.length > 1) throw new Error("read past the requested prefix");
      controller.enqueue(Uint8Array.of(1, 2, 3, 4));
    });
    const body = new ReadableStream({ pull, cancel }, { highWaterMark: 0 });
    const bytes = await downloadCappedBytes(
      async () => new Response(body),
      "https://example.com/ep.mp3",
      3,
    );
    expect(bytes).toEqual(Uint8Array.of(1, 2, 3));
    expect(pull).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("downloadCappedBytes handles non-OK and non-stream bodies", async () => {
    await expect(
      downloadCappedBytes(
        vi.fn(async () => new Response("nope", { status: 403 })) as unknown as typeof fetch,
        "https://example.com/ep.mp3",
        10,
        null,
      ),
    ).rejects.toThrow(/Download failed \(403\)/);

    const fetchNoBody = vi.fn(async () => {
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        body: null,
        async arrayBuffer() {
          return new Uint8Array([1, 2, 3, 4, 5]).buffer;
        },
      } as unknown as Response;
    });
    const bytes = await downloadCappedBytes(
      fetchNoBody as unknown as typeof fetch,
      "https://example.com/ep.mp3",
      3,
      null,
    );
    expect(Array.from(bytes)).toEqual([1, 2, 3]);
  });

  it("downloadToFile throws on non-OK responses and writes when body is missing", async ({
    onTestFinished,
  }) => {
    const root = mkdtempSync(join(tmpdir(), "summarize-podcast-dl-"));
    onTestFinished(() => fs.rm(root, { recursive: true, force: true }));
    const filePath = join(root, "episode.bin");

    await expect(
      downloadToFile(
        vi.fn(async () => new Response("nope", { status: 401 })) as unknown as typeof fetch,
        "https://example.com/ep.mp3",
        filePath,
        null,
      ),
    ).rejects.toThrow(/Download failed \(401\)/);

    const fetchNoBody = vi.fn(async () => {
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        body: null,
        async arrayBuffer() {
          return new Uint8Array([9, 8, 7]).buffer;
        },
      } as unknown as Response;
    });
    const written = await downloadToFile(
      fetchNoBody as unknown as typeof fetch,
      "https://example.com/ep.mp3",
      filePath,
      null,
    );
    expect(written).toBe(3);
    const disk = await fs.readFile(filePath);
    expect(Array.from(disk)).toEqual([9, 8, 7]);
  });
});
