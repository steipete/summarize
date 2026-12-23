import "./helpers/transcript-resources.js";
import { describe, expect, it } from "vitest";
import { createLinkPreviewClient } from "../packages/core/src/content/link-preview/client.js";
import type { FetchLinkContentOptions } from "../packages/core/src/content/link-preview/content/types.js";

const article = "This country has a long and interesting history. ".repeat(80).trim();
const clip = "A few lines from the anthem.";
const talk = "A speaker explains how the project began. ".repeat(40).trim();

async function extract(
  { text = article, caption = clip, metadata = "" } = {},
  options: FetchLinkContentOptions = {},
) {
  const html = `<html><head>${metadata}</head><body><article><p>${text}</p>
    <audio><track kind="subtitles" src="/en.vtt" srclang="en"></audio></article></body></html>`;
  const client = createLinkPreviewClient({
    fetch: async (url) =>
      String(url).endsWith(".vtt")
        ? new Response(`WEBVTT\n\n00:00:00.000 --> 00:00:04.000\n${caption}`, {
            headers: { "content-type": "text/vtt" },
          })
        : new Response(html, { headers: { "content-type": "text/html" } }),
    scrapeWithFirecrawl: async () => ({ html, markdown: text, metadata: null }),
  });
  return client.fetchLinkContent("https://example.com/article", {
    cacheMode: "bypass",
    ...options,
  });
}

describe("embedded audio and video captions", () => {
  it.each(["off", "always"] as const)(
    "keeps the full article with Firecrawl %s",
    async (firecrawl) => {
      const result = await extract({}, { firecrawl, transcriptTimestamps: true });
      expect(result.content).toBe(article);
      expect(result.transcriptSource).toBeNull();
      expect(result.transcriptTimedText).toBeNull();
      expect(result.diagnostics.transcript.textProvided).toBe(false);
      expect(result.diagnostics.embeddedVideo).toMatchObject({
        detected: true,
        used: false,
        composition: "article",
      });
    },
  );

  it.each([
    { text: "Listen to this recording." },
    { metadata: '<meta property="og:type" content="video.other">' },
    { metadata: '<script type="application/ld+json">{"@type":"PodcastEpisode"}</script>' },
    {
      metadata:
        '<meta property="og:video" content="/talk.mp4"><script type="application/ld+json">{"@type":"VideoObject"}</script>',
    },
  ])("prefers captions on media pages %o", async (page) => {
    const result = await extract(page);
    expect(result.content).toBe(`Transcript:\n${clip}`);
    expect(result.transcriptSource).toBe("embedded");
    expect(result.diagnostics.embeddedVideo?.composition).toBe("transcript");
  });

  it.each([
    '<script type="application/ld+json">{"@type":"VideoObject"}</script>',
    '<meta property="og:video" content="/trailer.mp4"><script type="application/ld+json">{"@graph":[{"@type":"NewsArticle"},{"@type":"VideoObject"}]}</script>',
  ])("keeps the article when its structured data describes a clip (%s)", async (metadata) => {
    expect((await extract({ metadata })).content).toBe(article);
  });

  it("preserves both substantial sections under a shared budget without repeating a transcript", async () => {
    const result = await extract({ caption: talk }, { maxCharacters: 600 });
    expect(result.content).toContain("Article:\nThis country");
    expect(result.content).toContain("Embedded media transcript:\nA speaker");
    expect(result.content.length).toBeLessThanOrEqual(600);
    expect(result.diagnostics.embeddedVideo?.composition).toBe("both");
    expect((await extract({ text: talk, caption: talk })).content).toBe(talk);
  });

  it("honors explicit transcript, article, and combined requests", async () => {
    expect((await extract({}, { mediaTranscript: "prefer" })).content).toBe(`Transcript:\n${clip}`);
    expect((await extract({}, { embeddedVideo: "prefer" })).content).toBe(`Transcript:\n${clip}`);
    expect((await extract({ text: "Short page" }, { embeddedVideo: "off" })).content).toBe(
      "Short page",
    );
    expect((await extract({}, { embeddedVideo: "both" })).content).toBe(
      `Article:\n${article}\n\nEmbedded media transcript:\n${clip}`,
    );
  });

  it("includes substantial show notes alongside a distinct talk unless transcript mode is explicit", async () => {
    const page = {
      caption: talk,
      metadata: `<script type="application/ld+json">{"@type":"PodcastEpisode","description":"${"Brief summary. ".repeat(15)}"}</script>`,
    };
    expect((await extract(page)).content).toBe(
      `Article:\n${article}\n\nEmbedded media transcript:\n${talk}`,
    );
    expect((await extract(page, { mediaTranscript: "prefer" })).content).toBe(
      `Transcript:\n${talk}`,
    );
  });

  it("keeps show notes that open with a quote from the recording", async () => {
    const text = `${talk.slice(0, 220)} ${article}`;
    const result = await extract({
      text,
      caption: talk,
      metadata: '<meta property="og:type" content="video.other">',
    });
    expect(result.content).toContain(article);
    expect(result.content).toContain(talk);
  });
});
