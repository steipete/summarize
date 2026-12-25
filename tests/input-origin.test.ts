import {
  createLinkPreviewClient,
  markFetchAsDnsPinned,
  readDnsPinnedAddresses,
} from "@steipete/summarize-core/content";
import { describe, expect, it, vi } from "vitest";
import { runCli } from "../src/run.js";
import { captureStream } from "./helpers/streams.js";

const address = { address: "192.168.1.20", family: 4 };
const lookup = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({ lookup }));

const local = "http://192.168.1.20:8080";
const remote = "https://93.184.216.34";
const options = { firecrawl: "off", cacheMode: "bypass" } as const;
const page = (src: string) =>
  new Response(`<article>News</article><video><track kind="captions" src="${src}"></video>`, {
    headers: { "content-type": "text/html" },
  });

describe("input URL origins", () => {
  it.each(["https://example.com", "http://nas.local", "http://192.0.2.10"])(
    "keeps offline renderers for %s",
    async (origin) => {
      lookup.mockClear();
      const renderer = {
        async render() {
          return new Response("<article>Today</article>", {
            headers: { "content-type": "text/html" },
          });
        },
      };
      const result = await createLinkPreviewClient({
        fetch: renderer.render.bind(renderer),
      }).fetchLinkContent(`${origin}/story`, options);
      expect(result.content).toContain("Today");
      expect(lookup).not.toHaveBeenCalled();
    },
  );

  it("applies the same address rules to bound global fetch", async () => {
    lookup.mockResolvedValueOnce([address]);
    const client = createLinkPreviewClient({ fetch: globalThis.fetch.bind(globalThis) });
    await expect(client.fetchLinkContent("https://example.com/story", options)).rejects.toThrow(
      /example\.com.*192\.168\.1\.20/,
    );
  });

  it.each(["http://nas.local:8080", "http://localhost:8080"])(
    "pins the page and its caption for %s",
    async (origin) => {
      const answer = origin.includes("localhost") ? { address: "127.0.0.1", family: 4 } : address;
      lookup.mockResolvedValue([answer, { address: "fe80::1", family: 6 }]);
      const fetch = markFetchAsDnsPinned(
        vi
          .fn<typeof globalThis.fetch>()
          .mockResolvedValueOnce(page("/clip"))
          .mockResolvedValueOnce(new Response("Weekly update")),
      );
      const result = await createLinkPreviewClient({ fetch }).fetchLinkContent(
        `${origin}/story`,
        options,
      );
      expect(result.content).toContain("Weekly update");
      expect(fetch.mock.calls.map(([input]) => input)).toEqual([
        `${origin}/story`,
        `${origin}/clip`,
      ]);
      for (const [, init] of fetch.mock.calls)
        expect(readDnsPinnedAddresses(init)).toEqual([answer]);
    },
  );

  it("pins public answers for a local name", async () => {
    const answer = { address: "2606:4700:4700::1111", family: 6 };
    lookup.mockResolvedValue([answer]);
    const fetch = markFetchAsDnsPinned(
      vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValue(new Response("News", { headers: { "content-type": "text/html" } })),
    );
    await createLinkPreviewClient({ fetch }).fetchLinkContent("https://news.local/story", options);
    expect(readDnsPinnedAddresses(fetch.mock.calls[0]?.[1])).toEqual([answer]);
  });

  it("resolves relative captions against the last page location", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.redirect(`${remote}/news/story`))
      .mockResolvedValueOnce(page("clip"))
      .mockResolvedValueOnce(new Response("Weekly update"));
    const result = await createLinkPreviewClient({ fetch }).fetchLinkContent(
      `${local}/start`,
      options,
    );
    expect(result.url).toBe(`${remote}/news/story`);
    expect(fetch.mock.calls.at(-1)?.[0]).toBe(`${remote}/news/clip`);
    expect(result.content).toContain("Weekly update");
  });

  it("uses the feed origin for both episode requests", async () => {
    const feed = `<rss><channel><item><enclosure url="${local}/clip.mp3" type="audio/mpeg"/></item></channel></rss>`;
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        new Response(feed, { headers: { "content-type": "application/rss+xml" } }),
      )
      .mockResolvedValueOnce(
        new Response(null, { headers: { "content-length": "2", "content-type": "audio/mpeg" } }),
      )
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2])));
    vi.stubGlobal("fetch", async () => Response.json({ text: "Weekly update" }));
    try {
      const result = await createLinkPreviewClient({
        fetch,
        openaiApiKey: "fixture",
      }).fetchLinkContent(`${local}/feed.xml`, options);
      expect(result.content).toContain("Weekly update");
      expect(
        fetch.mock.calls.slice(1).map(([input, init]) => [input, init?.method ?? "GET"]),
      ).toEqual([
        [`${local}/clip.mp3`, "HEAD"],
        [`${local}/clip.mp3`, "GET"],
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    [local, "http://192.168.1.21:8080"],
    [local, "http://192.168.1.20:8081"],
    [local, "https://192.168.1.20:8080"],
    [remote, local],
  ])("explains a different caption origin from %s to %s", async (origin, other) => {
    const fetch = vi.fn(async () => page(`${other}/track?lang=en`));
    const result = await createLinkPreviewClient({ fetch }).fetchLinkContent(
      `${origin}/story`,
      options,
    );
    const notes = result.diagnostics.transcript?.notes;
    expect(notes).toContain(other);
    expect(notes).toContain("scheme, host and port");
    expect(notes).not.toContain("lang=en");
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("includes the origin when resolving a linked name fails", async () => {
    lookup.mockRejectedValueOnce(new Error("unavailable"));
    const feed =
      '<rss><channel><item><podcast:transcript url="https://media.example/clip.txt"/></item></channel></rss>';
    const fetch = vi.fn(
      async () => new Response(feed, { headers: { "content-type": "application/rss+xml" } }),
    );
    const result = await createLinkPreviewClient({ fetch }).fetchLinkContent(
      `${remote}/feed.xml`,
      options,
    );
    expect(result.diagnostics.transcript?.notes).toMatch(/media\.example.*DNS lookup failed/);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("keeps the address diagnostic when no feed transcript is available", async () => {
    const feed = `<rss><channel>
      <item><podcast:transcript url="${remote}/first.txt"/></item>
      <item><podcast:transcript url="${local}/clip.txt"/></item>
    </channel></rss>`;
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        new Response(feed, { headers: { "content-type": "application/rss+xml" } }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    const result = await createLinkPreviewClient({ fetch }).fetchLinkContent(
      `${remote}/feed.xml`,
      options,
    );
    expect(result.diagnostics.transcript?.notes).toContain(local);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("keeps the public input scope when a custom page returns a different URL", async () => {
    const response = page("/track");
    Object.defineProperty(response, "url", { value: `${local}/story` });
    const fetch = vi.fn(async () => response);
    await expect(
      createLinkPreviewClient({ fetch }).fetchLinkContent("https://example.com/story", options),
    ).rejects.toThrow(/192\.168\.1\.20:8080.*original input/);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("requires individual redirect responses for linked captions", async () => {
    const response = new Response("Clip");
    Object.defineProperty(response, "redirected", { value: true });
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(page("/track"))
      .mockResolvedValueOnce(response);
    const result = await createLinkPreviewClient({ fetch }).fetchLinkContent(
      `${local}/story`,
      options,
    );
    expect(fetch.mock.calls[1]?.[1]?.redirect).toBe("manual");
    expect(result.diagnostics.transcript?.notes).toContain("return redirects for validation");
    expect(result.content).not.toContain("Clip");
  });

  it("keeps the original origin across caption redirects", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(page("/track"))
      .mockResolvedValueOnce(Response.redirect(`${remote}/one`))
      .mockResolvedValueOnce(Response.redirect("http://192.168.1.21/track"));
    const result = await createLinkPreviewClient({ fetch }).fetchLinkContent(
      `${local}/story`,
      options,
    );
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(result.diagnostics.transcript?.notes).toContain("http://192.168.1.21");
  });

  it("checks the page redirect before the CLI requests the next location", async () => {
    const fetch = vi.fn(async () => Response.redirect(`${local}/story`));
    await expect(
      runCli([`${remote}/story`, "--extract", "--no-cache", "--firecrawl", "off"], {
        env: {},
        fetch,
        stdout: captureStream().stream,
        stderr: captureStream().stream,
      }),
    ).rejects.toThrow(/192\.168\.1\.20:8080.*original input/);
    expect(fetch).toHaveBeenCalledOnce();
  });
});
