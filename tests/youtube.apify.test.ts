import { describe, expect, it, vi } from "vitest";
import type { TranscriptCacheGetResult } from "../packages/core/src/content/cache/types.js";
import { resolveTranscriptForLink } from "../packages/core/src/content/transcript/index.js";
import {
  apifyYoutubeCacheTag,
  cachedApifyActorMatches,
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

  it("calls the default Actor with only videoUrl, as before", async () => {
    const fetchMock = vi.fn(async () => Response.json([], { status: 200 }));
    await fetchTranscriptWithApify(
      fetchMock as unknown as typeof fetch,
      "TOKEN",
      "https://youtu.be/x",
    );

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain(`/v2/acts/${DEFAULT_APIFY_YOUTUBE_ACTOR}/run-sync-get-dataset-items`);
    expect(JSON.parse(String(init.body))).toEqual({ videoUrl: "https://youtu.be/x" });
  });

  it("keeps the default Actor's parser to Pinto Studio's data rows", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json([{ text: "Not Pinto" }, { transcript: "Not Pinto either" }], { status: 200 }),
    );
    expect(
      await fetchTranscriptWithApify(fetchMock as unknown as typeof fetch, "TOKEN", "url"),
    ).toBeNull();
  });

  it("calls the Actor it is given", async () => {
    const fetchMock = vi.fn(async () => Response.json([], { status: 200 }));
    await fetchTranscriptWithApify(
      fetchMock as unknown as typeof fetch,
      "TOKEN",
      "https://youtu.be/x",
      "someone~youtube-transcripts",
    );

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/v2/acts/someone~youtube-transcripts/run-sync-get-dataset-items");
    expect(JSON.parse(String(init.body))).toEqual({
      videoUrl: "https://youtu.be/x",
      videos: ["https://youtu.be/x"],
    });
  });

  it("supports text, transcript and segments dataset formats from a custom Actor", async () => {
    const run = async (items: unknown[]) =>
      fetchTranscriptWithApify(
        vi.fn(async () => Response.json(items, { status: 200 })) as unknown as typeof fetch,
        "TOKEN",
        "https://youtu.be/x",
        "someone~youtube-transcripts",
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
      await fetchTranscriptWithApify(
        fetchMock as unknown as typeof fetch,
        "TOKEN",
        "url",
        "someone~youtube-transcripts",
      ),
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

describe("cachedApifyActorMatches", () => {
  const custom = { SUMMARIZE_APIFY_YOUTUBE_ACTOR: "someone/name" };

  it("treats untagged Apify entries as the default Actor's", () => {
    const entry = { source: "apify", metadata: { provider: "apify" } };
    expect(cachedApifyActorMatches(entry, {})).toBe(true);
    expect(cachedApifyActorMatches(entry, custom)).toBe(false);
  });

  it("matches tagged entries only under the same Actor", () => {
    const entry = { source: "apify", metadata: { apifyActor: "someone~name" } };
    expect(cachedApifyActorMatches(entry, custom)).toBe(true);
    expect(cachedApifyActorMatches(entry, {})).toBe(false);
  });

  it("ignores entries that did not come from Apify", () => {
    expect(cachedApifyActorMatches({ source: "captionTracks", metadata: null }, custom)).toBe(true);
    expect(cachedApifyActorMatches(null, custom)).toBe(true);
  });
});

describe("shared transcript cache across Actor settings", () => {
  const VIDEO_URL = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

  function memoryCache() {
    const entries = new Map<string, TranscriptCacheGetResult>();
    return {
      entries,
      get: async ({ url }: { url: string }) => entries.get(url) ?? null,
      set: async (args: {
        url: string;
        content: string | null;
        source: TranscriptCacheGetResult["source"];
        metadata?: Record<string, unknown> | null;
        resourceKey: string | null;
      }) => {
        entries.set(args.url, {
          content: args.content,
          source: args.source,
          metadata: args.metadata ?? null,
          resourceKey: args.resourceKey,
          expired: false,
        });
      },
    };
  }

  function apifyFetch() {
    return vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("api.apify.com")) {
        return url.includes(`/acts/${DEFAULT_APIFY_YOUTUBE_ACTOR}/`)
          ? Response.json([{ data: [{ text: "from default" }] }], { status: 200 })
          : Response.json([{ text: "from custom" }], { status: 200 });
      }
      return new Response("<html></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    });
  }

  async function resolveWith(
    cache: ReturnType<typeof memoryCache>,
    fetchImpl: ReturnType<typeof apifyFetch>,
    env: Record<string, string | undefined>,
  ) {
    return resolveTranscriptForLink(
      VIDEO_URL,
      null,
      {
        fetch: fetchImpl as unknown as typeof fetch,
        env,
        scrapeWithFirecrawl: null,
        apifyApiToken: "TOKEN",
        ytDlpPath: null,
        transcriptCache: cache,
        onProgress: null,
      } as never,
      { youtubeTranscriptMode: "apify" },
    );
  }

  it("does not serve one Actor's cached transcript under another", async () => {
    const cache = memoryCache();
    const fetchImpl = apifyFetch();
    const apifyCalls = () =>
      fetchImpl.mock.calls.filter(([input]) => String(input).includes("api.apify.com")).length;

    const first = await resolveWith(cache, fetchImpl, {});
    expect(first.text).toBe("from default");
    expect(apifyCalls()).toBe(1);

    const custom = await resolveWith(cache, fetchImpl, {
      SUMMARIZE_APIFY_YOUTUBE_ACTOR: "someone/name",
    });
    expect(custom.text).toBe("from custom");
    expect(apifyCalls()).toBe(2);

    const customAgain = await resolveWith(cache, fetchImpl, {
      SUMMARIZE_APIFY_YOUTUBE_ACTOR: "someone/name",
    });
    expect(customAgain.text).toBe("from custom");
    expect(customAgain.diagnostics.cacheStatus).toBe("hit");
    expect(apifyCalls()).toBe(2);

    const defaultAgain = await resolveWith(cache, fetchImpl, {});
    expect(defaultAgain.text).toBe("from default");
    expect(apifyCalls()).toBe(3);
  });
});
