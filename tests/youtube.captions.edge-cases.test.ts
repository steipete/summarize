import "./helpers/transcript-resources.js";
import { describe, expect, it, vi } from "vitest";
import {
  extractYoutubeDurationSeconds,
  extractYoutubePlayerMetadata,
  fetchTranscriptFromCaptionTracks,
} from "../packages/core/src/content/transcript/providers/youtube/captions.js";

const jsonResponse = (payload: unknown, status = 200) => Response.json(payload, { status });

describe("YouTube captionTracks edge cases", () => {
  it("returns null when captions payload has no tracks and no Android API key exists", async () => {
    const html =
      "<!doctype html><html><head><title>Sample</title>" +
      '<script>var ytInitialPlayerResponse = {"captions":{"playerCaptionsTracklistRenderer":{}}};</script>' +
      "</head><body></body></html>";

    const fetchMock = vi.fn(async () => new Response("nope", { status: 500 }));

    const transcript = await fetchTranscriptFromCaptionTracks(
      fetchMock as unknown as typeof fetch,
      {
        html,
        originalUrl: "https://www.youtube.com/watch?v=abcdefghijk",
        videoId: "abcdefghijk",
      },
    );

    expect(transcript).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("falls back to XML URL when json3 is unparseable", async () => {
    const html =
      "<!doctype html><html><head><title>Sample</title>" +
      '<script>ytcfg.set({"INNERTUBE_API_KEY":"TEST_KEY","INNERTUBE_CONTEXT":{"client":{"clientName":"WEB","clientVersion":"1.0"}}});</script>' +
      "</head><body></body></html>";

    const fetchMock = vi.fn<[RequestInfo | URL, RequestInit?], Promise<Response>>((input) => {
      const url = typeof input === "string" ? input : input.url;

      if (url.includes("youtubei/v1/player")) {
        return Promise.resolve(
          jsonResponse({
            captions: {
              playerCaptionsTracklistRenderer: {
                captionTracks: [
                  {
                    baseUrl: "https://example.com/captions?lang=en&fmt=srv3",
                    languageCode: "en",
                  },
                ],
              },
            },
          }),
        );
      }

      if (url.startsWith("https://example.com/captions") && url.includes("fmt=json3")) {
        return Promise.resolve(new Response("[]", { status: 200 }));
      }

      if (url === "https://example.com/captions?lang=en") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              events: [{ segs: [{ utf8: "From xml url" }] }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }

      throw new Error(`Unexpected fetch call: ${url}`);
    });

    const transcript = await fetchTranscriptFromCaptionTracks(
      fetchMock as unknown as typeof fetch,
      {
        html,
        originalUrl: "https://www.youtube.com/watch?v=abcdefghijk",
        videoId: "abcdefghijk",
      },
    );

    expect(transcript?.text).toBe("From xml url");
  });

  it("extracts duration seconds from raw HTML when JSON parsing fails", () => {
    const html =
      "<!doctype html><html><head><title>Sample</title>" +
      '<script>var ytInitialPlayerResponse = {"videoDetails":{"lengthSeconds":"1980",}};</script>' +
      "</head><body></body></html>";

    expect(extractYoutubeDurationSeconds(html)).toBe(1980);
  });

  it("extracts the public view count from the initial player response", () => {
    const html = `ytInitialPlayerResponse = ${JSON.stringify({
      videoDetails: { lengthSeconds: "1980", viewCount: "19335" },
    })};`;

    expect(extractYoutubePlayerMetadata(html)).toEqual({
      durationSeconds: 1980,
      viewCount: 19_335,
    });
  });

  it("prefers a zero view count while taking missing duration from the microformat", () => {
    const html = `ytInitialPlayerResponse = ${JSON.stringify({
      videoDetails: { lengthSeconds: "0", viewCount: "0" },
      microformat: { playerMicroformatRenderer: { lengthSeconds: 112, viewCount: "400" } },
    })};`;
    expect(extractYoutubePlayerMetadata(html)).toEqual({ durationSeconds: 112, viewCount: 0 });
  });

  it("distinguishes an unavailable count from a missing player response", () => {
    const unavailableHtml = `ytInitialPlayerResponse = ${JSON.stringify({
      playabilityStatus: { status: "LOGIN_REQUIRED" },
    })};`;

    expect(extractYoutubePlayerMetadata(unavailableHtml)).toEqual({
      durationSeconds: null,
      viewCount: null,
    });
    expect(extractYoutubePlayerMetadata("<html></html>")).toBeNull();
  });
});
