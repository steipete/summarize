import { readFile } from "node:fs/promises";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  markFetchAsDnsPinned,
  readDnsPinnedAddresses,
} from "../packages/core/src/content/fetch-capabilities.js";
import { fetchTranscript as generic } from "../packages/core/src/content/transcript/providers/generic.js";
import { fetchTranscript as podcast } from "../packages/core/src/content/transcript/providers/podcast.js";
import { acquireYtDlpMedia } from "../packages/core/src/content/transcript/providers/youtube/yt-dlp-media.js";

const lookup = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({ lookup }));

const address = { address: "93.184.216.34", family: 4 };
const url = "https://example.com/story";
const options = {
  apifyApiToken: null,
  youtubeTranscriptMode: "auto" as const,
  mediaTranscriptMode: "auto" as const,
  ytDlpPath: null,
};

describe("transcript resource requests", () => {
  beforeEach(() => {
    lookup.mockReset().mockResolvedValue([address]);
  });

  it("downloads an embedded file with the selected transport and cleans it up", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const media = await acquireYtDlpMedia({
      ytDlpPath: null,
      url: "https://example.com/story.mp4",
      service: "generic",
      mediaKind: "video",
      mediaCache: null,
      downloadVideo: false,
      localFileInput: null,
      embedded: { fetch: async () => new Response(bytes), maxBytes: 3 },
    });
    try {
      expect(media.mediaType).toBe("video/mp4");
      expect(new Uint8Array(await readFile(media.filePath))).toEqual(bytes);
    } finally {
      await media.cleanup();
    }
    await expect(readFile(media.filePath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("keeps playlist handling for direct inputs", async () => {
    const transport = vi.fn(async () => new Response(null));
    const result = await generic(
      { url, html: '<video src="/show.m3u8"></video>', resourceKey: null },
      { ...options, mediaTranscriptMode: "prefer", openaiApiKey: "fixture", fetch: transport },
    );
    expect(result.notes).toContain("playlist URL directly");
    expect(transport).not.toHaveBeenCalled();
  });

  it("checks a new media location before continuing a download", async () => {
    lookup.mockResolvedValueOnce([address]).mockResolvedValueOnce([]);
    const transport = vi.fn(async () => Response.redirect("https://cdn.example/clip.mp4"));
    const result = await generic(
      { url, html: '<video src="/clip.mp4"></video>', resourceKey: null },
      {
        ...options,
        mediaTranscriptMode: "prefer",
        ytDlpPath: null,
        openaiApiKey: "fixture",
        fetch: markFetchAsDnsPinned(transport),
      },
    );
    expect(result.text).toBeNull();
    expect(transport).toHaveBeenCalledOnce();
    expect(lookup.mock.calls.map(([host]) => host)).toEqual(["example.com", "cdn.example"]);
  });

  it("resolves each caption location separately", async () => {
    lookup.mockResolvedValueOnce([address]).mockResolvedValueOnce([]);
    const transport = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      Response.redirect("https://cdn.example/track"),
    );
    const result = await generic(
      { url, html: '<track kind="captions" src="/track">', resourceKey: null },
      { ...options, fetch: markFetchAsDnsPinned(transport) },
    );
    expect(result.text).toBeNull();
    expect(lookup.mock.calls.map(([host]) => host)).toEqual(["example.com", "cdn.example"]);
    expect(transport).toHaveBeenCalledOnce();
    const init = transport.mock.calls[0]?.[1];
    expect(init?.redirect).toBe("manual");
    expect(readDnsPinnedAddresses(init)).toEqual([address]);
  });

  it.each([
    ['{"feedUrl":"https://media.example/feed"}', ["GET"]],
    [
      '<rss><channel><item><enclosure url="https://media.example/episode.mp3"/></item></channel></rss>',
      ["HEAD", "GET"],
    ],
  ] as const)("uses the selected address for podcast requests %#", async (html, methods) => {
    const transport = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 404 }),
    );
    await podcast(
      { url, html, resourceKey: null },
      { ...options, fetch: markFetchAsDnsPinned(transport), openaiApiKey: "fixture" },
    );
    expect(transport.mock.calls.map(([, init]) => init?.method ?? "GET")).toEqual(methods);
    for (const [, init] of transport.mock.calls) {
      expect(init?.redirect).toBe("manual");
      expect(readDnsPinnedAddresses(init)).toEqual([address]);
    }
  });
});
