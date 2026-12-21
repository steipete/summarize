import { describe, expect, it } from "vitest";
import { detectPrimaryVideoDetailsFromHtml } from "../packages/core/src/content/link-preview/content/video.js";

const BASE_URL = "https://example.com/article";
const YT_ID = "dQw4w9WgXcQ";

describe("detectPrimaryVideoDetailsFromHtml", () => {
  it.each([
    ["iframe", `<iframe src="https://www.youtube.com/embed/${YT_ID}?rel=0"></iframe>`],
    ["iframe", `<iframe src="https://youtu.be/${YT_ID}"></iframe>`],
    ["iframe", `<iframe src="https://www.youtube-nocookie.com/embed/${YT_ID}"></iframe>`],
    [
      "open-graph",
      `<meta property="og:video:url" content="https://www.youtube.com/embed/${YT_ID}">`,
    ],
    [
      "open-graph",
      `<meta property="og:video:url" content="https://www.youtube-nocookie.com/embed/${YT_ID}">`,
    ],
  ])("detects %s YouTube videos in %s", (source, html) => {
    expect(detectPrimaryVideoDetailsFromHtml(html, BASE_URL)).toEqual({
      source,
      confidence: "high",
      video: { kind: "youtube", url: `https://www.youtube.com/watch?v=${YT_ID}` },
    });
  });

  const og = '<meta property="og:video" content="https://cdn.example.com/video.mp4">';
  it.each([
    ["open-graph", og, "https://cdn.example.com/video.mp4"],
    [
      "open-graph",
      `<iframe src="http://[invalid"></iframe>${og}`,
      "https://cdn.example.com/video.mp4",
    ],
    [
      "open-graph",
      '<meta name="og:video" value="https://cdn.example.com/video.webm">',
      "https://cdn.example.com/video.webm",
    ],
    [
      "video-tag",
      '<meta property="og:video" content="https://cdn.example.com/not-video.txt"><video><source src="/assets/movie.mp4"></video>',
      "https://example.com/assets/movie.mp4",
    ],
    [
      "video-tag",
      '<video src="/assets/movie.m4v"></video>',
      "https://example.com/assets/movie.m4v",
    ],
  ])("detects direct %s videos in %s", (source, html, url) => {
    expect(detectPrimaryVideoDetailsFromHtml(html, BASE_URL)).toEqual({
      source,
      confidence: "high",
      video: { kind: "direct", url },
    });
  });

  it("rejects unsafe direct video URL schemes", () => {
    for (const value of [
      "javascript:alert(1).mp4",
      "data:text/plain,hello.mp4",
      "file:///tmp/video.mp4",
      "ftp://cdn.example.com/video.mp4",
    ]) {
      const html = `<meta property="og:video" content="${value}">`;
      expect(detectPrimaryVideoDetailsFromHtml(html, BASE_URL)).toBeNull();
    }
  });

  it("returns null for invalid YouTube embed ids", () => {
    const html = `<iframe src="https://www.youtube.com/embed/not-valid"></iframe>`;
    expect(detectPrimaryVideoDetailsFromHtml(html, BASE_URL)).toBeNull();
  });

  it("returns null when no usable video is present", () => {
    const html = "<div>No video here</div>";
    expect(detectPrimaryVideoDetailsFromHtml(html, BASE_URL)).toBeNull();
  });

  it("lowers confidence when a single iframe disagrees with OpenGraph", () => {
    const html = `<meta property="og:video" content="https://youtu.be/abcdefghijk">
      <iframe src="https://www.youtube.com/embed/${YT_ID}"></iframe>`;
    expect(detectPrimaryVideoDetailsFromHtml(html, BASE_URL)).toMatchObject({
      source: "iframe",
      confidence: "medium",
      video: { url: `https://www.youtube.com/watch?v=${YT_ID}` },
    });
  });

  it("ignores incidental embedded media on Loom recording pages", () => {
    const html = `<iframe src="https://www.youtube.com/embed/${YT_ID}"></iframe>`;
    expect(
      detectPrimaryVideoDetailsFromHtml(
        html,
        "https://www.loom.com/share/ef3224a48a084371bd6d766ee81f083f",
      ),
    ).toBeNull();
  });

  it("marks unrelated multiple iframe videos as ambiguous", () => {
    const html = `
      <iframe src="https://www.youtube.com/embed/${YT_ID}"></iframe>
      <iframe src="https://www.youtube.com/embed/abcdefghijk"></iframe>`;
    expect(detectPrimaryVideoDetailsFromHtml(html, BASE_URL)).toMatchObject({
      source: "iframe",
      confidence: "medium",
    });
  });

  it("prefers the sole video inside main content when several embeds exist", () => {
    const html = `
      <aside><iframe src="https://www.youtube.com/embed/abcdefghijk"></iframe></aside>
      <main><iframe src="https://www.youtube.com/embed/${YT_ID}"></iframe></main>`;
    expect(detectPrimaryVideoDetailsFromHtml(html, BASE_URL)).toMatchObject({
      source: "iframe",
      confidence: "high",
      video: { url: `https://www.youtube.com/watch?v=${YT_ID}` },
    });
  });

  it("uses OpenGraph to disambiguate several iframe videos", () => {
    const html = `
      <meta property="og:video" content="https://www.youtube.com/embed/${YT_ID}">
      <iframe src="https://www.youtube.com/embed/abcdefghijk"></iframe>
      <iframe src="https://www.youtube.com/embed/${YT_ID}"></iframe>`;
    expect(detectPrimaryVideoDetailsFromHtml(html, BASE_URL)).toMatchObject({
      source: "open-graph",
      confidence: "high",
      video: { url: `https://www.youtube.com/watch?v=${YT_ID}` },
    });
  });
});
