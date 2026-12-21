import { describe, expect, it, vi } from "vitest";
import { runCli } from "../src/run.js";
import { captureStream } from "./helpers/streams.js";

async function extractFeed(type: "text/vtt" | "application/json", body: string, flags: string[]) {
  const feedUrl = "https://example.com/podcast.xml";
  const transcriptUrl = "http://93.184.216.34/episode";
  const feed = `<?xml version="1.0"?><rss version="2.0" xmlns:podcast="https://podcastindex.org/namespace/1.0"><channel><title>Test podcast</title><item><title>Beacon-731</title><podcast:transcript url="${transcriptUrl}" type="${type}"/></item></channel></rss>`;
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === feedUrl)
      return new Response(feed, { headers: { "content-type": "application/xml" } });
    if (url === transcriptUrl) return new Response(body, { headers: { "content-type": type } });
    throw new Error(`Unexpected fetch: ${url}`);
  });
  const stdout = captureStream();
  await runCli([feedUrl, "--extract", "--no-cache", "--timeout", "2s", ...flags], {
    env: {},
    fetch: fetchImpl,
    stdout: stdout.stream,
    stderr: captureStream().stream,
  });
  expect(fetchImpl).toHaveBeenCalledWith(transcriptUrl, expect.anything());
  return stdout.getText();
}

describe("CLI podcast feed extraction", () => {
  it("follows published RSS transcripts instead of printing the feed XML", async () => {
    const text = await extractFeed(
      "text/vtt",
      "WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nSeventeen sensors are ready at North Pier.\n",
      ["--plain"],
    );
    expect(text).toContain("Seventeen sensors are ready at North Pier.");
    expect(text).not.toContain("<rss");
  });

  it("uses published Podcasting 2.0 speaker cues without a transcription provider", async () => {
    const body = JSON.stringify({
      version: "1.0.0",
      segments: [{ body: "Hello", startTime: 0.5, endTime: 1.25, speaker: "Alice" }],
    });
    const result = await extractFeed("application/json", body, ["--timestamps", "--json"]);
    expect(JSON.parse(result).extracted).toMatchObject({
      transcriptSource: "podcastTranscript",
      transcriptSegments: [{ text: "Hello", startMs: 500, endMs: 1250, speaker: "Alice" }],
      diagnostics: { transcript: { attemptedProviders: ["podcastTranscript"] } },
    });
  });
});
