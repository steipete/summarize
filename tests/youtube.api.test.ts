import { describe, expect, it, vi } from "vitest";
import {
  buildYoutubeiHeaders,
  extractTranscriptFromTranscriptEndpoint,
  extractYoutubeiBootstrap,
  extractYoutubeiTranscriptConfig,
  fetchTranscriptFromTranscriptEndpoint,
} from "../packages/core/src/content/transcript/providers/youtube/api.js";

function transcriptResponse(initialSegments: unknown[]) {
  const body = { transcriptSegmentListRenderer: { initialSegments } };
  const content = { transcriptSearchPanelRenderer: { body } };
  const transcriptRenderer = { content };
  return { actions: [{ updateEngagementPanelAction: { content: { transcriptRenderer } } }] };
}

describe("YouTube transcript parsing", () => {
  it("keeps optional and player-only metadata out of transcript headers", () => {
    const config = {
      clientName: "",
      clientVersion: null,
      pageCl: Number.NaN,
      xsrfToken: "player-only",
    };
    const headers = buildYoutubeiHeaders("https://www.youtube.com/watch?v=test", config);
    expect(headers).toMatchObject({
      "Content-Type": "application/json",
      Origin: "https://www.youtube.com",
      Referer: "https://www.youtube.com/watch?v=test",
      "X-Goog-AuthUser": "0",
    });
    expect(headers).not.toHaveProperty("X-Youtube-Client-Name");
    expect(headers).not.toHaveProperty("X-Youtube-Client-Version");
    expect(headers).not.toHaveProperty("X-Youtube-Page-CL");
    expect(headers).not.toHaveProperty("X-Youtube-Identity-Token");
  });

  it("extracts youtubei transcript config from bootstrap HTML", () => {
    const html =
      "<!doctype html><html><head>" +
      '<script>ytcfg.set({"INNERTUBE_API_KEY":"TEST_KEY","INNERTUBE_CONTEXT":{"client":{"clientName":"WEB","clientVersion":"1.0"}}});</script>' +
      '<script>var ytInitialPlayerResponse = {"getTranscriptEndpoint":{"params":"TEST_PARAMS"}};</script>' +
      "</head><body></body></html>";

    const config = extractYoutubeiTranscriptConfig(html);
    expect(config).toEqual(
      expect.objectContaining({
        apiKey: "TEST_KEY",
        params: "TEST_PARAMS",
      }),
    );
  });

  it("returns null for transcript config when bootstrap or params are missing", () => {
    expect(extractYoutubeiTranscriptConfig("<html></html>")).toBeNull();

    const missingParams =
      "<!doctype html><html><head>" +
      '<script>ytcfg.set({"INNERTUBE_API_KEY":"TEST_KEY","INNERTUBE_CONTEXT":{"client":{"clientName":"WEB","clientVersion":"1.0"}}});</script>' +
      "</head><body></body></html>";
    expect(extractYoutubeiTranscriptConfig(missingParams)).toBeNull();

    const missingContext =
      "<!doctype html><html><head>" +
      '<script>ytcfg.set({"INNERTUBE_API_KEY":"TEST_KEY","INNERTUBE_CONTEXT":"nope"});</script>' +
      '<script>var ytInitialPlayerResponse = {"getTranscriptEndpoint":{"params":"TEST_PARAMS"}};</script>' +
      "</head><body></body></html>";
    expect(extractYoutubeiTranscriptConfig(missingContext)).toBeNull();
  });

  it("prefers VISITOR_DATA and normalizes client name from bootstrap", () => {
    const html =
      "<!doctype html><html><head>" +
      "<script>ytcfg.set({" +
      '"INNERTUBE_API_KEY":"TEST_KEY",' +
      '"INNERTUBE_CONTEXT":{"client":{"clientName":"WEB","clientVersion":"1.0","visitorData":"CTX_VISITOR"}},' +
      '"VISITOR_DATA":"BOOTSTRAP_VISITOR",' +
      '"INNERTUBE_CONTEXT_CLIENT_NAME":1,' +
      '"INNERTUBE_CONTEXT_CLIENT_VERSION":"2.0",' +
      '"PAGE_CL":123,' +
      '"PAGE_BUILD_LABEL":"test-label"' +
      "});</script>" +
      '<script>var ytInitialPlayerResponse = {"getTranscriptEndpoint":{"params":"TEST_PARAMS"}};</script>' +
      "</head><body></body></html>";

    const config = extractYoutubeiTranscriptConfig(html);
    expect(config).toEqual(
      expect.objectContaining({
        apiKey: "TEST_KEY",
        params: "TEST_PARAMS",
        visitorData: "BOOTSTRAP_VISITOR",
        clientName: "1",
        clientVersion: "2.0",
        pageCl: 123,
        pageLabel: "test-label",
      }),
    );
  });

  it("returns null when transcript payload is missing segments", () => {
    expect(extractTranscriptFromTranscriptEndpoint({ actions: [] })).toBeNull();
    expect(extractTranscriptFromTranscriptEndpoint(null)).toBeNull();
  });

  it("extracts transcript lines from youtubei payload", () => {
    const payload = transcriptResponse([
      null,
      {},
      { transcriptSegmentRenderer: { snippet: { runs: null } } },
      {
        transcriptSegmentRenderer: {
          snippet: { runs: [{ text: "Line " }, null, { text: 2 }, { text: "1" }] },
          startMs: "1000",
          durationMs: "2000",
        },
      },
      {
        transcriptSegmentRenderer: {
          snippet: { runs: [{ text: "Line 2" }] },
          startMs: "3000",
          durationMs: "1500",
        },
      },
    ]);

    const transcript = extractTranscriptFromTranscriptEndpoint(payload);
    expect(transcript?.text).toBe("Line 1\nLine 2");
    expect(transcript?.segments).toEqual([
      { startMs: 1000, endMs: 3000, text: "Line 1" },
      { startMs: 3000, endMs: 4500, text: "Line 2" },
    ]);
  });

  it("fetches transcript endpoint and returns null for non-2xx/invalid JSON", async () => {
    const fetchOk = vi.fn<typeof fetch>(async () =>
      Response.json(
        transcriptResponse([
          { transcriptSegmentRenderer: { snippet: { runs: [{ text: "Hello" }] } } },
        ]),
      ),
    );
    const config = {
      apiKey: "TEST_KEY",
      context: { client: {} },
      params: "P",
      clientName: "1",
      clientVersion: "2.0",
      visitorData: "VISITOR",
      pageCl: 99,
      pageLabel: "label",
    };

    const originalUrl = "https://www.youtube.com/watch?v=abcdefghijk";
    const request = { config, originalUrl };
    const transcript = await fetchTranscriptFromTranscriptEndpoint(fetchOk, request);
    expect(transcript).toEqual({ text: "Hello", segments: null });
    const [url, init] = fetchOk.mock.calls[0];
    expect(url).toBe("https://www.youtube.com/youtubei/v1/get_transcript?key=TEST_KEY");
    expect(init?.headers).toMatchObject({
      "X-Youtube-Client-Name": "1",
      "X-Youtube-Client-Version": "2.0",
      "X-Goog-Visitor-Id": "VISITOR",
      "X-Youtube-Page-CL": "99",
      "X-Youtube-Page-Label": "label",
    });
    expect(init?.headers).not.toHaveProperty("Accept-Encoding");
    expect(JSON.parse(String(init?.body))).toEqual({
      context: { client: { originalUrl } },
      params: "P",
    });
    for (const status of [403, 200]) {
      const invalid = async () => new Response("nope", { status });
      expect(await fetchTranscriptFromTranscriptEndpoint(invalid, request)).toBeNull();
    }
  });

  it("adds compression headers under Bun", () => {
    vi.stubGlobal("Bun", {});
    try {
      const headers = buildYoutubeiHeaders("https://www.youtube.com/", {});
      expect(headers["Accept-Encoding"]).toBe("gzip, deflate");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("uses the endpoint-specific version and visitor fields", () => {
    const data = {
      INNERTUBE_API_KEY: "test",
      INNERTUBE_CONTEXT: { client: { visitorData: "client" } },
      VISITOR_DATA: "top",
      INNERTUBE_CONTEXT_CLIENT_VERSION: "transcript",
      INNERTUBE_CLIENT_VERSION: "player",
      XSRF_TOKEN: "player-only",
    };
    const html = `<script>ytcfg.set(${JSON.stringify(data)})</script>{"getTranscriptEndpoint":{"params":"P"}}`;
    const transcript = extractYoutubeiTranscriptConfig(html);
    expect(transcript).toMatchObject({ visitorData: "top", clientVersion: "transcript" });
    expect(transcript).not.toHaveProperty("xsrfToken");
    expect(extractYoutubeiBootstrap(html)).toMatchObject({
      visitorData: "client",
      clientVersion: "player",
      xsrfToken: "player-only",
    });
  });

  it("extracts youtubei bootstrap fields when present and returns null for invalid context", () => {
    const invalid =
      "<!doctype html><html><head>" +
      '<script>ytcfg.set({"INNERTUBE_CONTEXT":"nope"});</script>' +
      "</head><body></body></html>";
    expect(extractYoutubeiBootstrap(invalid)).toBeNull();

    const html =
      "<!doctype html><html><head>" +
      "<script>ytcfg.set({" +
      '"INNERTUBE_API_KEY":"TEST_KEY",' +
      '"INNERTUBE_CONTEXT":{"client":{"clientName":"WEB","clientVersion":"1.0","visitorData":"CTX_VISITOR"}},' +
      '"INNERTUBE_CLIENT_VERSION":"9.9",' +
      '"INNERTUBE_CONTEXT_CLIENT_NAME":"WEB",' +
      '"PAGE_CL":123,' +
      '"PAGE_BUILD_LABEL":"label",' +
      '"XSRF_TOKEN":"xsrf"' +
      "});</script>" +
      "</head><body></body></html>";

    const bootstrap = extractYoutubeiBootstrap(html);
    expect(bootstrap).toEqual(
      expect.objectContaining({
        apiKey: "TEST_KEY",
        clientVersion: "9.9",
        clientName: "WEB",
        visitorData: "CTX_VISITOR",
        pageCl: 123,
        pageLabel: "label",
        xsrfToken: "xsrf",
      }),
    );
  });
});
