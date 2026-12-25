import "./helpers/page-fetch.js";
import { describe, expect, it, vi } from "vitest";
import { markFetchAsDnsPinned as pageFetch } from "../packages/core/src/content/fetch-capabilities.js";
import { fetchLinkContent } from "../packages/core/src/content/link-preview/content/index.js";
import { toTwitterSyndicationUrl } from "../packages/core/src/content/link-preview/content/twitter-utils.js";
import { buildExtractFinishLabel } from "../src/run/finish-line-labels.js";
import { deriveExtractionUi } from "../src/run/flows/url/extract.js";

describe("Twitter Syndication API Extraction", () => {
  it("extracts tweet text, author header, quoted tweet, and photos from syndication API", async () => {
    const tweetUrl = "https://x.com/0xLupenn/status/2094533934960758909";
    const syndicationUrl = toTwitterSyndicationUrl("2094533934960758909");

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.url;
      if (url === syndicationUrl) {
        return new Response(
          JSON.stringify({
            text: "This man teaches calculus at a community college.",
            user: { name: "Lupen", screen_name: "0xLupenn" },
            quoted_tweet: {
              text: "Engineers passed calculus because of him.",
              user: { screen_name: "student" },
            },
            photos: [{ url: "https://pbs.twimg.com/media/test.jpg" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === tweetUrl) {
        return new Response("Not found", { status: 404 });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const progressEvents: string[] = [];
    const result = await fetchLinkContent(
      tweetUrl,
      {},
      {
        env: {},
        fetch: pageFetch(fetchMock),
        scrapeWithFirecrawl: null,
        apifyApiToken: null,
        ytDlpPath: null,
        convertHtmlToMarkdown: null,
        transcriptCache: null,
        onProgress: (e) => progressEvents.push(e.kind),
      },
    );

    expect(result.diagnostics.strategy).toBe("twitter-syndication");
    expect(result.content).toContain("**Lupen (@0xLupenn)**");
    expect(result.content).toContain("This man teaches calculus at a community college.");
    expect(result.content).toContain(
      "> Quoted @student: Engineers passed calculus because of him.",
    );
    expect(result.content).toContain("![photo](https://pbs.twimg.com/media/test.jpg)");

    expect(progressEvents).toContain("twitter-syndication-start");
    expect(progressEvents).toContain("twitter-syndication-done");

    const label = buildExtractFinishLabel({
      extracted: { diagnostics: result.diagnostics as any },
      format: "text",
      markdownMode: "off",
      hasMarkdownLlmCall: false,
    });
    expect(label).toEqual({ kind: "extract", format: "text", via: "twitter-syndication" });

    const extractionUi = deriveExtractionUi(result);
    expect(extractionUi.viaSourceLabel).toBe(", twitter-syndication");
    expect(extractionUi.footerParts).toContain("twitter-syndication");
  });

  it("falls back to Nitter when Twitter Syndication API fails with HTTP 404", async () => {
    const tweetUrl = "https://x.com/user/status/123";
    const syndicationUrl = toTwitterSyndicationUrl("123");

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.url;
      if (url === syndicationUrl) {
        return new Response("Not found", { status: 404 });
      }
      if (url.includes("nitter")) {
        return new Response(
          "<html><head><title>Tweet</title></head><body><article>Content from Nitter</article></body></html>",
          { status: 200, headers: { "Content-Type": "text/html" } },
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const result = await fetchLinkContent(
      tweetUrl,
      {},
      {
        env: {},
        fetch: pageFetch(fetchMock),
        scrapeWithFirecrawl: null,
        apifyApiToken: null,
        ytDlpPath: null,
        convertHtmlToMarkdown: null,
        transcriptCache: null,
      },
    );

    expect(fetchMock).toHaveBeenNthCalledWith(1, syndicationUrl, expect.any(Object));
    expect(result.diagnostics.strategy).toBe("nitter");
    expect(result.content).toContain("Content from Nitter");
  });

  it.each(["tweet", "quoted tweet"])(
    "falls back when the %s text is explicitly truncated",
    async (kind) => {
      const tweetUrl = "https://x.com/user/status/123";
      const payload = {
        text: "A truncated preview...",
        ...(kind === "tweet"
          ? { note_tweet: { id: "456" } }
          : { quoted_tweet: { text: "Quoted preview...", note_tweet: { id: "456" } } }),
      };
      const result = await fetchLinkContent(
        tweetUrl,
        {},
        {
          env: {},
          fetch: pageFetch(async (input: RequestInfo | URL) => {
            const url = typeof input === "string" ? input : input.url;
            if (url === toTwitterSyndicationUrl("123")) return Response.json(payload);
            return new Response(
              "<html><body><article>The complete long-form tweet from Nitter.</article></body></html>",
              {
                headers: { "Content-Type": "text/html" },
              },
            );
          }),
          scrapeWithFirecrawl: null,
          apifyApiToken: null,
          ytDlpPath: null,
          convertHtmlToMarkdown: null,
          transcriptCache: null,
        },
      );

      expect(result.diagnostics.strategy).toBe("nitter");
      expect(result.content).toContain("The complete long-form tweet from Nitter.");
      expect(result.content).not.toContain("preview");
    },
  );

  it("emits exactly one twitter-syndication-done event with ok:false when post-fetch parsing throws", async () => {
    const tweetUrl = "https://x.com/user/status/123";
    const syndicationUrl = toTwitterSyndicationUrl("123");

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.url;
      if (url === syndicationUrl) {
        return new Response("Invalid { non-json body", {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not found", { status: 404 });
    });

    const progressEvents: Array<{ kind: string; ok?: boolean }> = [];
    await fetchLinkContent(
      tweetUrl,
      {},
      {
        env: {},
        fetch: pageFetch(fetchMock),
        scrapeWithFirecrawl: null,
        apifyApiToken: null,
        ytDlpPath: null,
        convertHtmlToMarkdown: null,
        transcriptCache: null,
        onProgress: (e) => progressEvents.push({ kind: e.kind, ok: (e as any).ok }),
      },
    ).catch(() => {});

    const doneEvents = progressEvents.filter((e) => e.kind === "twitter-syndication-done");
    expect(doneEvents).toEqual([{ kind: "twitter-syndication-done", ok: false }]);
  });

  it("preserves literal HTML-like markup in tweet and quoted tweet text without sanitization loss", async () => {
    const tweetUrl = "https://x.com/developer/status/99999";
    const syndicationUrl = toTwitterSyndicationUrl("99999");

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.url;
      if (url === syndicationUrl) {
        return new Response(
          JSON.stringify({
            text: 'Look at this snippet: <script>alert(1)</script> and <div class="box">sample</div>',
            user: { name: "Dev & Ops", screen_name: "dev" },
            quoted_tweet: {
              text: "Quoted snippet: <custom-tag>foo</custom-tag>",
              user: { screen_name: "reviewer" },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const result = await fetchLinkContent(
      tweetUrl,
      {},
      {
        env: {},
        fetch: pageFetch(fetchMock),
        scrapeWithFirecrawl: null,
        apifyApiToken: null,
        ytDlpPath: null,
        convertHtmlToMarkdown: null,
        transcriptCache: null,
      },
    );

    expect(result.diagnostics.strategy).toBe("twitter-syndication");
    expect(result.content).toContain("<script>alert(1)</script>");
    expect(result.content).toContain('<div class="box">sample</div>');
    expect(result.content).toContain("<custom-tag>foo</custom-tag>");
  });

  it("extracts tweets containing ordinary block-page phrases without false-positive rejection", async () => {
    const tweetUrl = "https://x.com/status_bot/status/88888";
    const syndicationUrl = toTwitterSyndicationUrl("88888");

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.url;
      if (url === syndicationUrl) {
        return new Response(
          JSON.stringify({
            text: "Something went wrong with the server deployment. Please try again later.",
            user: { name: "Status Bot", screen_name: "status_bot" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const result = await fetchLinkContent(
      tweetUrl,
      {},
      {
        env: {},
        fetch: pageFetch(fetchMock),
        scrapeWithFirecrawl: null,
        apifyApiToken: null,
        ytDlpPath: null,
        convertHtmlToMarkdown: null,
        transcriptCache: null,
      },
    );

    expect(result.diagnostics.strategy).toBe("twitter-syndication");
    expect(result.content).toContain("Something went wrong with the server deployment.");
    expect(result.content).toContain("Please try again later.");
  });
});
