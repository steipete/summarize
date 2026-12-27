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
  previewOnly = false,
  html = null,
}: {
  items: string;
  guid?: unknown;
  otherGuid?: string;
  otherTitle?: string;
  title?: string;
  query?: string;
  truncated?: boolean;
  previewOnly?: boolean;
  html?: string | null;
}) {
  const requests: string[] = [];
  const result = await fetchTranscript(
    {
      url: "https://podcasts.apple.com/us/podcast/test/id123" + query,
      html,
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
                ...(previewOnly
                  ? { previewUrl: base + "/clip.mp3" }
                  : { episodeUrl: base + "/target.mp3" }),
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

  it.each(["  ", 123, "unmatched", null])("uses a unique title if the GUID is %j", async (guid) => {
    const { result, requests } = await lookup({
      guid,
      title: "Café & Tea",
      items: other.replace("other", "target") + target("<title>Cafe &amp; Tea</title>"),
    });
    expect(requests).toEqual([base + "/target.txt"]);
    expect(result.metadata?.episodeMatch).toBe("title");
  });

  it("uses the newest GUID only for show URLs", async () => {
    const items = other + target("<guid>target</guid>");
    expect((await lookup({ query: "", items })).requests).toEqual([base + "/target.txt"]);
    expect((await lookup({ query: "?i=999", title: "Missing", items })).requests).toEqual([]);
  });

  it("does not use a preview clip as a conflicting enclosure", async () => {
    const { requests } = await lookup({
      previewOnly: true,
      guid: "",
      title: "Special",
      items: target(`<title>Special</title><enclosure url="${base}/full.mp3"/>`),
    });
    expect(requests).toEqual([base + "/target.txt"]);
  });

  it("preserves the first published transcript for a show page without an episode title", async () => {
    const html = `<script>{"feedUrl":"${feedUrl}"}</script>`;
    const { requests, result } = await lookup({ html, query: "", items: other });
    expect(requests).toEqual([base + "/other.txt"]);
    expect(result.metadata?.episodeMatch).toBe("feed");
  });

  it("does not pick the sole enclosure or transcript for an unidentified episode page", async () => {
    const items = other.replace("<guid>", `<enclosure url="${base}/other.mp3"/><guid>`);
    for (const html of [
      `<script>{"feedUrl":"${feedUrl}"}</script>`,
      `<rss><channel>${items}</channel></rss>`,
    ]) {
      const { requests, result } = await lookup({ html, items });
      expect(requests).toEqual([]);
      expect(result.text).toBeNull();
    }
  });

  it("rejects ambiguous titles on embedded Apple pages as well", async () => {
    const html = `<meta name="apple:title" content="Weekly"/><script>{"feedUrl":"${feedUrl}"}</script>`;
    const { requests } = await lookup({ html, items: other + target("<title>Weekly</title>") });
    expect(requests).toEqual([]);
  });

  it.each([`url=${base}/other.json`, "url"])(
    "rejects malformed transcript attributes: %s",
    async (attribute) => {
      const items = target(`<guid>target</guid><podcast:transcript ${attribute} />`);
      expect((await lookup({ items })).requests).toEqual([]);
    },
  );

  it("discards a match when a broken end tag hides a second matching item", async () => {
    const items =
      target("<guid>target</guid>").replace("</item>", "</item\n") + target("<guid>target</guid>");
    expect((await lookup({ items })).requests).toEqual([]);
  });

  it("uses the exact GUID for different editions of the same recording", async () => {
    const audio = `<enclosure url="${base}/target.mp3"/>`;
    const items = other.replace("<item>", "<item>" + audio) + target(audio + "<guid>target</guid>");
    expect((await lookup({ items })).requests).toEqual([base + "/target.txt"]);
  });

  it("rejects duplicate transcript URL attributes", async () => {
    const items = `<item><guid>target</guid><podcast:transcript url="${base}/other.txt" url="${base}/target.txt"/></item>`;
    expect((await lookup({ items })).requests).toEqual([]);
  });

  it("rejects a GUID or title that only matches in a second channel", async () => {
    const items =
      other + "</channel><channel>" + target("<title>Special</title><guid>target</guid>");
    for (const guid of ["target", ""]) {
      expect((await lookup({ items, title: "Special", guid })).requests).toEqual([]);
    }
  });

  it("keeps case-distinct identifiers separate when both episodes are present", async () => {
    const { requests } = await lookup({
      otherGuid: "TARGET",
      items: other.replace("other", "TARGET") + target("<guid>target</guid>"),
    });
    expect(requests).toEqual([base + "/target.txt"]);
  });

  it("trims GUIDs without folding case or normalizing interior whitespace", async () => {
    const matched = await lookup({ guid: "  A b  ", items: target("<guid> A b </guid>") });
    expect(matched.requests).toEqual([base + "/target.txt"]);
    for (const guid of ["a b", "A  b", "A B", "unknown"]) {
      const conflict = await lookup({
        guid: "A b",
        title: "Special",
        items: target(`<guid>${guid}</guid><title>Special</title>`),
      });
      expect(conflict.requests).toEqual([]);
    }
  });

  it("distinguishes case-only GUID differences when audio confirms the unique title", async () => {
    const { requests } = await lookup({
      guid: "",
      title: "Special",
      items:
        other +
        target(`<title>Special</title><guid>OTHER</guid><enclosure url="${base}/target.mp3"/>`),
    });
    expect(requests).toEqual([base + "/target.txt"]);
  });

  it.each([
    "<guid>target<em>-extra</em></guid>",
    "<title>Special<em> edition</em></title>",
    "<title>Spec</title><title>ial</title>",
  ])("refuses malformed identity fields: %s", async (fields) => {
    const { requests } = await lookup({ title: "Special", items: target(fields) });
    expect(requests).toEqual([]);
  });

  it("can match an untitled track by GUID", async () => {
    const { requests } = await lookup({ title: "", items: other + target("<guid>target</guid>") });
    expect(requests).toEqual([base + "/target.txt"]);
  });

  it("does not choose the newest episode when an explicit ID is outside the lookup", async () => {
    const { requests } = await lookup({
      query: "?i=999",
      title: "Special",
      items: target("<title>Special</title><guid>target</guid>"),
    });
    expect(requests).toEqual([]);
  });

  it.each([
    {
      reason: "GUID reused in Apple",
      otherGuid: " target ",
      items: target("<title>Special</title><guid>target</guid>"),
    },
    {
      reason: "GUID reused in RSS",
      items:
        "<item><guid>target</guid></item>" + target("<title>Special</title><guid> target </guid>"),
    },
    {
      reason: "reused RSS GUID without an Apple GUID",
      guid: "",
      items:
        "<item><guid>reused</guid></item>" + target("<title>Special</title><guid> reused </guid>"),
    },
    {
      reason: "a reused GUID on a new episode with different audio and title",
      items: target(
        `<title>New release</title><guid>target</guid><enclosure url="${base}/new.mp3"/>`,
      ),
    },
    {
      reason: "a copied GUID on a sibling enclosure",
      items: target(
        `<title>Special</title><guid>target</guid><enclosure url="${base}/other.mp3"/>`,
      ),
    },
    {
      reason: "the selected audio on another item",
      guid: "",
      items:
        `<item><title>Updated</title><enclosure url="${base}/target.mp3"/></item>` +
        target("<title>Special</title>"),
    },
    {
      reason: "two items claiming the selected audio",
      guid: "",
      items:
        `<item><title>Updated</title><enclosure url="${base}/target.mp3"/></item>` +
        target(`<title>Special</title><enclosure url="${base}/target.mp3"/>`),
    },
    {
      reason: "namesake outside the Apple window",
      items: target("<title>Special</title><guid>older</guid>"),
    },
    {
      reason: "different enclosure without a GUID",
      guid: "",
      items: target(`<title>Special</title><enclosure url="${base}/other.mp3"/>`),
    },
    {
      reason: "a case-only GUID match on a different item",
      guid: "TARGET",
      items: other.replace("other", "target") + target("<title>Special</title>"),
    },
    {
      reason: "sibling GUID with different casing",
      guid: "",
      items: target("<title>Special</title><guid> OTHER </guid>"),
    },
    {
      reason: "matching item without transcript",
      items: "<item><guid>target</guid></item>" + target("<title>Special</title>"),
    },
  ])("skips a unique title with $reason", async (input) => {
    expect((await lookup({ title: "Special", ...input })).requests).toEqual([]);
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
