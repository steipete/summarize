import "./helpers/transcript-resources.js";
import { describe, expect, it } from "vitest";
import { fetchTranscript } from "../packages/core/src/content/transcript/providers/podcast.js";

const base = "https://93.184.216.34";
const feedUrl = base + "/feed";
const other = `<item><title>Weekly</title><guid>other</guid><podcast:transcript url="${base}/other.txt"/></item>`;

async function lookup({
  items,
  guid = "target",
  otherGuid = "other",
  otherTitle = "Weekly",
  title = "Weekly",
  query = "?i=456",
  truncated = false,
}: {
  items: string;
  guid?: unknown;
  otherGuid?: string;
  otherTitle?: string;
  title?: string;
  query?: string;
  truncated?: boolean;
}) {
  const requests: string[] = [];
  const result = await fetchTranscript(
    {
      url: "https://podcasts.apple.com/us/podcast/test/id123" + query,
      html: null,
      resourceKey: null,
    },
    {
      fetch: async (input) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.startsWith("https://itunes.apple.com/lookup")) {
          return Response.json({
            results: [
              { wrapperType: "track", kind: "podcast", feedUrl },
              {
                wrapperType: "podcastEpisode",
                trackId: 455,
                trackName: otherTitle,
                episodeGuid: otherGuid,
                episodeUrl: base + "/other.mp3",
                releaseDate: "2023-01-01",
              },
              {
                wrapperType: "podcastEpisode",
                trackId: 456,
                trackName: title,
                episodeGuid: guid,
                episodeUrl: base + "/target.mp3",
                releaseDate: "2024-01-01",
              },
            ],
          });
        }
        if (url === feedUrl)
          return new Response("<rss><channel>" + items + (truncated ? "" : "</channel></rss>"));
        requests.push(url);
        return new Response(url === base + "/target.txt" ? "Correct" : "Other");
      },
      scrapeWithFirecrawl: null,
      apifyApiToken: null,
      youtubeTranscriptMode: "auto",
      mediaTranscriptMode: "auto",
      ytDlpPath: null,
      groqApiKey: null,
      falApiKey: null,
      openaiApiKey: null,
      env: { SUMMARIZE_DISABLE_LOCAL_WHISPER_CPP: "1" },
    },
  );
  return { result, requests };
}

function target(fields: string) {
  return `<item>${fields}<podcast:transcript url="${base}/target.txt"/></item>`;
}

describe("Apple Podcasts RSS episode identity", () => {
  it.each([
    ["Weekly", "target", "target"],
    ["日本語の短いタイトル", "target", "target"],
    ["😀", "target", "target"],
    ["Town & Country", "  Case&<A&lt;  ", "Case&amp;&#60;&#x41;&amp;lt;"],
    ["Weekly", "https://example.org/a&amp;b", "<![CDATA[https://example.org/a&amp;b]]>"],
  ])("uses the exact GUID for %s (%s)", async (title, guid, xml) => {
    const { result, requests } = await lookup({
      guid,
      title,
      items: other + target(`<title>Weekly</title><guid isPermaLink="false">${xml}</guid>`),
    });
    expect(requests).toEqual([base + "/target.txt"]);
    expect(result.text).toBe("Correct");
    expect(result.metadata).toMatchObject({ episodeId: "456", episodeMatch: "guid" });
    expect(result.metadata).not.toHaveProperty("episodeGuid");
    expect(result.notes).not.toContain(guid.trim());
  });

  it("selects the requested older track even when the newest namesake comes first", async () => {
    const { result, requests } = await lookup({
      query: "?i=455",
      items: target("<title>Weekly</title><guid>target</guid>") + other,
    });
    expect(requests).toEqual([base + "/other.txt"]);
    expect(result.text).toBe("Other");
    expect(result.metadata).toMatchObject({ episodeId: "455", episodeMatch: "guid" });
  });

  it("does not use a sibling when only its title survives in a shorter feed", async () => {
    expect((await lookup({ items: other.replace("<guid>other</guid>", "") })).requests).toEqual([]);
    expect(
      (await lookup({ title: "Updated", items: other.replace("Weekly", "Updated") })).requests,
    ).toEqual([]);
  });

  it("rejects a GUID repeated on an item with multiple GUIDs", async () => {
    const items =
      "<item><guid>target</guid><guid>extra</guid></item>" + target("<guid>target</guid>");
    expect((await lookup({ items })).requests).toEqual([]);
  });

  it("does not trust a partial match in a truncated or deeply nested feed", async () => {
    const items = target("<guid>target</guid>");
    for (const partial of [
      items,
      items.replace("</item>", ""),
      items + "<item><link>https://example.org/",
    ]) {
      expect((await lookup({ items: partial, truncated: true })).requests).toEqual([]);
    }
    expect(
      (await lookup({ items: items + "<x>".repeat(300) + "</x>".repeat(300) })).requests,
    ).toEqual([]);
  });

  it("ignores examples inside descriptions, CDATA and comments", async () => {
    const example = other.replace("other", "target");
    const fields = `<guid>target</guid><description><podcast:transcript url="${base}/nested.json"/></description>`;
    const { requests } = await lookup({
      items:
        `<!--${example}--><description><![CDATA[${example}]]></description>` +
        other.replace("<guid>other</guid>", "<description><guid>target</guid></description>") +
        target(fields),
    });
    expect(requests).toEqual([base + "/target.txt"]);
  });

  it.each(["  ", 123, "TARGET", "unmatched", null])(
    "uses a unique title if the GUID is %j",
    async (guid) => {
      const { result, requests } = await lookup({
        guid,
        title: "Café & Tea",
        items: other.replace("other", "target") + target("<title>Cafe &amp; Tea</title>"),
      });
      expect(requests).toEqual([base + "/target.txt"]);
      expect(result.metadata?.episodeMatch).toBe("title");
    },
  );

  it("uses the newest GUID only for show URLs", async () => {
    const items = other + target("<guid>target</guid>");
    expect((await lookup({ query: "", items })).requests).toEqual([base + "/target.txt"]);
    expect((await lookup({ query: "?i=999", title: "Missing", items })).requests).toEqual([]);
  });

  it("allows a unique title to disambiguate a reused GUID", async () => {
    const { requests, result } = await lookup({
      title: "Special",
      otherGuid: "target",
      items: other.replace("other", "target") + target("<title>Special</title><guid>target</guid>"),
    });
    expect(requests).toEqual([base + "/target.txt"]);
    expect(result.metadata?.episodeMatch).toBe("title");
  });

  const namesake = target("<title>Weekly!</title><guid>target</guid>");
  const withoutTranscript = "<item><guid>target</guid></item>";
  it.each([
    { reason: "no GUID", guid: "", items: other + namesake },
    { reason: "duplicate lookup GUID", otherGuid: "target", items: other + namesake },
    { reason: "duplicate RSS GUID", items: other + namesake + withoutTranscript },
    { reason: "no transcript on the matching item", items: other + withoutTranscript },
    {
      reason: "ambiguous RSS title",
      guid: "",
      title: "Weekly",
      items: "<item><title>Weekly</title></item>" + namesake,
      otherTitle: "Other",
    },
  ])("never tries a namesake with $reason", async (input) => {
    expect((await lookup(input)).requests).toEqual([]);
  });
});
