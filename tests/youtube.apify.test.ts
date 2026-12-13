import { describe, expect, it, vi } from "vitest";
import {
  apifyYoutubeCacheTag,
  DEFAULT_APIFY_YOUTUBE_ACTOR,
  fetchTranscriptWithApify,
  resolveApifyYoutubeActor,
} from "../packages/core/src/content/transcript/providers/youtube/apify.js";
import { daemonTranscriptNamespace } from "../src/daemon/transcript-namespace.js";

describe("YouTube Apify transcript provider", () => {
  it("returns null when token is missing", async () => {
    const fetchMock = vi.fn(async () => new Response("nope", { status: 500 }));
    expect(
      await fetchTranscriptWithApify(fetchMock as unknown as typeof fetch, null, "url"),
    ).toBeNull();
  });

  it("supports Pinto Studio dataset format", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json(
        [
          {
            data: [
              { start: "0", dur: "1", text: " Line 1 " },
              { start: "1", dur: "1", text: "Line 2" },
            ],
          },
        ],
        { status: 200 },
      ),
    );

    expect(
      await fetchTranscriptWithApify(
        fetchMock as unknown as typeof fetch,
        "TOKEN",
        "https://youtu.be/x",
      ),
    ).toBe("Line 1\nLine 2");
  });

  it("returns null for non-2xx and non-array payloads", async () => {
    const fetchNotOk = vi.fn(async () => new Response("nope", { status: 401 }));
    expect(
      await fetchTranscriptWithApify(fetchNotOk as unknown as typeof fetch, "TOKEN", "url"),
    ).toBeNull();

    const fetchNotArray = vi.fn(async () => Response.json({ ok: true }, { status: 200 }));
    expect(
      await fetchTranscriptWithApify(fetchNotArray as unknown as typeof fetch, "TOKEN", "url"),
    ).toBeNull();
  });

  it("calls the default Actor with videoUrl and videos", async () => {
    const fetchMock = vi.fn(async () => Response.json([], { status: 200 }));
    await fetchTranscriptWithApify(
      fetchMock as unknown as typeof fetch,
      "TOKEN",
      "https://youtu.be/x",
    );

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain(`/v2/acts/${DEFAULT_APIFY_YOUTUBE_ACTOR}/run-sync-get-dataset-items`);
    expect(JSON.parse(String(init.body))).toEqual({
      videoUrl: "https://youtu.be/x",
      videos: ["https://youtu.be/x"],
    });
  });

  it("calls the Actor it is given", async () => {
    const fetchMock = vi.fn(async () => Response.json([], { status: 200 }));
    await fetchTranscriptWithApify(
      fetchMock as unknown as typeof fetch,
      "TOKEN",
      "https://youtu.be/x",
      "someone~youtube-transcripts",
    );

    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toContain("/v2/acts/someone~youtube-transcripts/run-sync-get-dataset-items");
  });

  it("supports text, transcript and segments dataset formats", async () => {
    const run = async (items: unknown[]) =>
      fetchTranscriptWithApify(
        vi.fn(async () => Response.json(items, { status: 200 })) as unknown as typeof fetch,
        "TOKEN",
        "https://youtu.be/x",
      );

    expect(await run([{ status: "ok", text: " Line 1 Line 2 " }])).toBe("Line 1 Line 2");
    expect(await run([{ transcript: "Whole transcript" }])).toBe("Whole transcript");
    expect(await run([{ transcript: [{ text: "A" }, { text: " B " }] }])).toBe("A\nB");
    expect(
      await run([
        {
          segments: [
            { start: 0, text: "A" },
            { start: 1, text: "B" },
          ],
        },
      ]),
    ).toBe("A\nB");
  });

  it("skips items without a transcript", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json(
        [
          { status: "no_transcript", text: "" },
          { status: "ok", text: "Found" },
        ],
        { status: 200 },
      ),
    );
    expect(
      await fetchTranscriptWithApify(fetchMock as unknown as typeof fetch, "TOKEN", "url"),
    ).toBe("Found");
  });
});

describe("resolveApifyYoutubeActor", () => {
  it("uses the default Actor when the setting is empty", () => {
    expect(resolveApifyYoutubeActor({})).toBe(DEFAULT_APIFY_YOUTUBE_ACTOR);
    expect(resolveApifyYoutubeActor({ SUMMARIZE_APIFY_YOUTUBE_ACTOR: "  " })).toBe(
      DEFAULT_APIFY_YOUTUBE_ACTOR,
    );
  });

  it("accepts an id, username/name, username~name and Store links", () => {
    const resolve = (value: string) =>
      resolveApifyYoutubeActor({ SUMMARIZE_APIFY_YOUTUBE_ACTOR: value });

    expect(resolve("AbC123xyz")).toBe("AbC123xyz");
    expect(resolve("someone/youtube-transcripts")).toBe("someone~youtube-transcripts");
    expect(resolve("someone~youtube-transcripts")).toBe("someone~youtube-transcripts");
    expect(resolve("https://apify.com/someone/youtube-transcripts")).toBe(
      "someone~youtube-transcripts",
    );
    expect(resolve("https://apify.com/someone/youtube-transcripts/?fpr=x")).toBe(
      "someone~youtube-transcripts",
    );
  });

  it("falls back to the default Actor for values that are not an Actor", () => {
    const resolve = (value: string) =>
      resolveApifyYoutubeActor({ SUMMARIZE_APIFY_YOUTUBE_ACTOR: value });

    expect(resolve("a/b/c")).toBe(DEFAULT_APIFY_YOUTUBE_ACTOR);
    expect(resolve("../acts")).toBe(DEFAULT_APIFY_YOUTUBE_ACTOR);
    expect(resolve("someone/name?token=x")).toBe(DEFAULT_APIFY_YOUTUBE_ACTOR);
  });
});

describe("Apify Actor cache identity", () => {
  it("keeps default cache keys and separates custom Actors", () => {
    expect(apifyYoutubeCacheTag({})).toBeNull();
    expect(
      apifyYoutubeCacheTag({ SUMMARIZE_APIFY_YOUTUBE_ACTOR: DEFAULT_APIFY_YOUTUBE_ACTOR }),
    ).toBeNull();
    expect(apifyYoutubeCacheTag({ SUMMARIZE_APIFY_YOUTUBE_ACTOR: "someone/name" })).toBe(
      "apify=someone~name",
    );
    expect(apifyYoutubeCacheTag({ SUMMARIZE_APIFY_YOUTUBE_ACTOR: "a/b/c" })).toBeNull();
  });

  it("gives the daemon a separate transcript namespace for a custom Actor", () => {
    expect(daemonTranscriptNamespace({})).toBe("yt:auto");
    expect(daemonTranscriptNamespace({ SUMMARIZE_APIFY_YOUTUBE_ACTOR: "someone/name" })).toBe(
      "yt:auto:apify=someone~name",
    );
  });
});
