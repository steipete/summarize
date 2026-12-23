import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { extractBilibiliTranscriptInTab } from "../apps/chrome-extension/src/entrypoints/background/bilibili-transcript";
import { parseBilibiliPageVideo } from "../apps/chrome-extension/src/lib/bilibili-page-transcript";

const videoUrl = "https://www.bilibili.com/video/BV1ipnr6cExW/";
const cid = 42932375196;
const aid = 117479317706862;
const captionUrl = "https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/fixture";
const originalUrl = (part: number) =>
  `//aisubtitle.hdslb.com/bfs/ai_subtitle/prod/${aid}${part}${"a".repeat(32)}`;

function track(lan = "ai-en", subtitle_url = captionUrl) {
  return { lan, subtitle_url, is_lock: false, type: lan.startsWith("ai-") ? 1 : 0 };
}

describe("Bilibili captions in the active browser tab", () => {
  let href = videoUrl;
  let view: unknown;
  let metadata: unknown;
  let captions: unknown;
  let fetchImpl: ReturnType<typeof vi.fn<typeof fetch>>;
  let executeScript: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    href = videoUrl;
    view = {
      code: 0,
      data: { bvid: "BV1ipnr6cExW", aid, pages: [{ page: 1, cid, duration: 567 }] },
    };
    metadata = { code: 0, data: { cid, subtitle: { subtitles: [track()] } } };
    captions = {
      body: [
        { from: 1.16, to: 2.96, content: "First caption" },
        { from: 562, to: 562.8, content: "Last caption" },
      ],
    };
    vi.stubGlobal("location", {
      get href() {
        return href;
      },
    });
    fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      const payload =
        url.pathname === "/x/web-interface/view"
          ? view
          : url.pathname === "/x/player/wbi/v2" || url.pathname === "/x/player/v2"
            ? metadata
            : captions;
      return new Response(JSON.stringify(payload), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchImpl);
    executeScript = vi.fn(
      async (options: { func: (...args: never[]) => unknown; args: unknown[] }) => {
        // Run Chrome's serialized function without module scope or imported helpers.
        const injected: (...args: unknown[]) => unknown = Function(
          `return (${options.func.toString()})`,
        )();
        return [{ result: await injected(...options.args) }];
      },
    );
    vi.stubGlobal("chrome", { scripting: { executeScript } });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("retrieves timestamped AI captions with login only on Bilibili's API", async () => {
    const result = await extractBilibiliTranscriptInTab(7, 10_000, videoUrl);
    expect(result).toEqual({
      ok: true,
      url: videoUrl,
      text: "Transcript:\n[0:01] First caption\n[9:22] Last caption",
      transcriptTimedText: "[0:01] First caption\n[9:22] Last caption",
      truncated: false,
      durationSeconds: 567,
      language: "ai-en",
      generated: true,
    });
    expect(executeScript).toHaveBeenCalledWith(
      expect.objectContaining({ target: { tabId: 7 }, world: "MAIN" }),
    );
    expect(
      fetchImpl.mock.calls.map(([url, options]) => [String(url), options?.credentials]),
    ).toEqual([
      ["https://api.bilibili.com/x/web-interface/view?bvid=BV1ipnr6cExW", "include"],
      [`https://api.bilibili.com/x/player/wbi/v2?bvid=BV1ipnr6cExW&cid=${cid}`, "include"],
      [captionUrl, "omit"],
    ]);
    expect(fetchImpl.mock.calls.every(([, options]) => options?.redirect === "error")).toBe(true);
  });

  it("resolves the requested part instead of using the first page or a stale player CID", async () => {
    href = `${videoUrl}?p=2`;
    view = {
      code: 0,
      data: {
        bvid: "BV1ipnr6cExW",
        pages: [
          { page: 1, cid: 1 },
          { page: 2, cid, duration: 12 },
        ],
      },
    };
    expect(await extractBilibiliTranscriptInTab(7, 10_000, href)).toMatchObject({
      ok: true,
      url: href,
      durationSeconds: 12,
    });
    expect(String(fetchImpl.mock.calls[1]?.[0])).toContain(`cid=${cid}`);
  });

  it("prefers human English captions over generated English and Chinese", async () => {
    metadata = {
      code: 0,
      data: {
        cid,
        subtitle: {
          subtitles: [track("ai-zh", `${captionUrl}/zh`), track(), track("en", `${captionUrl}/en`)],
        },
      },
    };
    expect(await extractBilibiliTranscriptInTab(7, 10_000, href)).toMatchObject({
      ok: true,
      language: "en",
      generated: false,
    });
    expect(String(fetchImpl.mock.calls.at(-1)?.[0])).toBe(`${captionUrl}/en`);
  });

  const choose = async (subtitles: unknown[], asr_language?: string) => {
    metadata = { code: 0, data: { cid, asr_language, subtitle: { subtitles } } };
    return extractBilibiliTranscriptInTab(7, 10_000, href);
  };

  const aiTracks = ["en", "ja", "zh", "ko", "fr"].map((language) => ({
    ...track(`ai-${language}`, `//aisubtitle.hdslb.com/bfs/ai_subtitle/prod/${language}?part=1`),
    ai_type: language === "zh" ? 0 : 1,
  }));

  const stallRequest = (path: string) => {
    vi.useFakeTimers();
    const normalFetch = fetchImpl.getMockImplementation()!;
    fetchImpl.mockImplementation((url, options) => {
      if (!String(url).includes(path)) return normalFetch(url, options);
      return new Promise((_, reject) => {
        options?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    });
  };

  it("tries English if the original AI track stalls, within the overall deadline", async () => {
    stallRequest("/zh?");
    const result = choose(aiTracks, "cmn");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await result).toMatchObject({ ok: true, language: "ai-en", generated: true });
    expect(fetchImpl.mock.calls.slice(2).map(([url]) => String(url))).toEqual([
      `https:${aiTracks[2]!.subtitle_url}`,
      `https:${aiTracks[0]!.subtitle_url}`,
    ]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("uses the current page's matching part when the public view API would return 412", async () => {
    vi.stubGlobal("__INITIAL_STATE__", { videoData: (view as { data: unknown }).data });
    const normalFetch = fetchImpl.getMockImplementation()!;
    fetchImpl.mockImplementation((url, options) =>
      String(url).includes("/web-interface/view")
        ? Promise.resolve(new Response("", { status: 412 }))
        : normalFetch(url, options),
    );
    expect(await choose(aiTracks, "cmn")).toMatchObject({ ok: true, language: "ai-zh" });
    expect(fetchImpl.mock.calls[0]?.[0]).toContain(`cid=${cid}`);
  });

  it("ignores stale page state and verifies the selected CID on the player response", async () => {
    vi.stubGlobal("__INITIAL_STATE__", {
      videoData: { bvid: "BV1111111111", pages: [{ page: 1, cid: 1 }] },
    });
    metadata = { code: 0, data: { cid: 1, subtitle: { subtitles: aiTracks } } };
    expect(await extractBilibiliTranscriptInTab(7, 10_000, href)).toMatchObject({
      ok: false,
      error: expect.stringContaining("CID mismatch"),
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["", 0],
    [captionUrl, 403],
    [captionUrl, 404],
  ] as const)(
    "refreshes the JSON inventory once for a missing or expired AI URL (%s)",
    async (url, status) => {
      const normalFetch = fetchImpl.getMockImplementation()!;
      let reads = 0;
      fetchImpl.mockImplementation(async (input, options) => {
        if (String(input).includes("/x/player/") && ++reads === 2) {
          metadata = { code: 0, data: { cid, subtitle: { subtitles: aiTracks } } };
        }
        if (String(input) === captionUrl) return new Response("", { status });
        return normalFetch(input, options);
      });
      expect(await choose([track("ai-zh", url)])).toMatchObject({ ok: true, language: "ai-zh" });
      expect(reads).toBe(2);
      expect(fetchImpl.mock.calls.at(-1)?.[1]?.credentials).toBe("omit");
    },
  );

  it("identifies each failed AI track without logging URLs, query strings or exceptions", async () => {
    const normalFetch = fetchImpl.getMockImplementation()!;
    fetchImpl.mockImplementation(async (url, options) => {
      if (String(url).includes("/zh?")) return new Response("expired", { status: 403 });
      if (String(url).includes("/en?")) throw new TypeError(`Cannot load ${url}`);
      if (String(url).includes("/ja?")) return new Response("<html>");
      return normalFetch(url, options);
    });
    const result = await choose([
      ...aiTracks.slice(0, 3),
      track("ai-ko", ""),
      track("ai-fr", "https://untrusted.example/test?part=1"),
    ]);
    if (result.ok) throw new Error("Expected caption failure");
    expect(result.error).toContain("ai-zh=HTTP 403");
    expect(result.error).toContain("ai-en=network");
    expect(result.error).toContain("ai-ja=invalid JSON");
    expect(result.error).toContain("ai-ko=missing URL");
    expect(result.error).toContain("ai-fr=blocked host");
    expect(result.error).not.toMatch(/part=|hdslb|untrusted|https:|Cannot load/);
    expect(fetchImpl).toHaveBeenCalledTimes(6);
  });

  it("keeps the original failure if a fresh inventory is unavailable", async () => {
    const normalFetch = fetchImpl.getMockImplementation()!;
    fetchImpl.mockImplementation(async (input, options) => {
      if (String(input) !== captionUrl) return normalFetch(input, options);
      metadata = { code: -400 };
      return new Response("", { status: 403 });
    });
    expect(await choose([track("ai-zh")])).toMatchObject({
      ok: false,
      error: "Bilibili captions: ai-zh=HTTP 403, refresh=API code -400",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it("reports a signed-out inventory separately from a failed caption download", async () => {
    metadata = { code: 0, data: { cid, need_login_subtitle: true, subtitle: { subtitles: [] } } };
    expect(await extractBilibiliTranscriptInTab(7, 10_000, href)).toMatchObject({
      ok: false,
      error: "Bilibili player: login required for captions",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it.each([403, 503])(
    "uses the other player JSON endpoint for the same part after HTTP %i",
    async (status) => {
      const normalFetch = fetchImpl.getMockImplementation()!;
      fetchImpl.mockImplementation(async (input, options) =>
        String(input).includes("/wbi/")
          ? new Response("", { status })
          : normalFetch(input, options),
      );
      expect(await choose([track("ai-zh", originalUrl(cid))], "cmn")).toMatchObject({
        ok: true,
        language: "ai-zh",
      });
      expect(fetchImpl.mock.calls[2]).toEqual([
        `https://api.bilibili.com/x/player/v2?bvid=BV1ipnr6cExW&cid=${cid}`,
        expect.objectContaining({ credentials: "include", redirect: "error" }),
      ]);
      expect(fetchImpl.mock.calls.at(-1)?.[1]?.credentials).toBe("omit");
    },
  );

  it("leaves time for the second player endpoint when the first stalls", async () => {
    stallRequest("/wbi/");
    const normalFetch = fetchImpl.getMockImplementation()!;
    fetchImpl.mockImplementation(async (url, options) => {
      if (String(url).includes("/prod/")) {
        await new Promise<void>((resolve, reject) => {
          options?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
          setTimeout(resolve, 2_000);
        });
      }
      return normalFetch(url, options);
    });
    const original = track("ai-zh", originalUrl(cid));
    const result = choose([original, aiTracks[0], aiTracks[1], original], "cmn");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await result).toMatchObject({ ok: true, language: "ai-zh" });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects foreign AI objects even when their part ID starts with the selected CID", async () => {
    const result = await choose([track("ai-zh", originalUrl(cid * 10)), aiTracks[0]], "cmn");
    expect(result).toMatchObject({ ok: true, language: "ai-en", skipped: "ai-zh=part mismatch" });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("requires part evidence on the alternate endpoint even when the player echoes the CID", async () => {
    const normalFetch = fetchImpl.getMockImplementation()!;
    fetchImpl.mockImplementation(async (url, options) =>
      String(url).includes("/wbi/") ? new Response("", { status: 503 }) : normalFetch(url, options),
    );
    expect(await choose([track("ai-zh", originalUrl(cid + 1)), aiTracks[0]], "cmn")).toMatchObject({
      ok: false,
      error: "Bilibili captions: ai-zh=part mismatch, ai-en=unverified part",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("stops at a Bilibili risk-control response", async () => {
    const normalFetch = fetchImpl.getMockImplementation()!;
    fetchImpl.mockImplementation(async (url, options) =>
      String(url).includes("/wbi/") ? new Response("", { status: 412 }) : normalFetch(url, options),
    );
    expect(await choose(aiTracks)).toMatchObject({
      ok: false,
      reason: "blocked",
      error: "Bilibili player: HTTP 412",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it.each([-352, -412, -509, -799])("stops on a JSON block or rate limit (%i)", async (code) => {
    metadata = { code };
    expect(await extractBilibiliTranscriptInTab(7, 10_000, href)).toMatchObject({
      ok: false,
      reason: "blocked",
      error: `Bilibili player: API code ${code}`,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("stops downloads and cancels a pending inventory refresh on HTTP 412", async () => {
    const normalFetch = fetchImpl.getMockImplementation()!;
    fetchImpl.mockImplementation(async (url, options) =>
      String(url).includes("/en?") ? new Response("", { status: 412 }) : normalFetch(url, options),
    );
    expect(await choose([track("ai-zh", ""), aiTracks[0], aiTracks[1]], "cmn")).toMatchObject({
      ok: false,
      reason: "blocked",
      error: "Bilibili captions: ai-zh=missing URL, ai-en=HTTP 412",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("leaves time to refresh missing links if the final track stalls", async () => {
    stallRequest("/en?");
    const normalFetch = fetchImpl.getMockImplementation()!;
    let reads = 0;
    fetchImpl.mockImplementation((input, options) => {
      if (String(input).includes("/x/player/") && ++reads === 2) {
        metadata = { code: 0, data: { cid, subtitle: { subtitles: aiTracks } } };
      }
      return normalFetch(input, options);
    });
    const result = choose([track("ai-zh", ""), aiTracks[0]], "cmn");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await result).toMatchObject({
      ok: true,
      language: "ai-zh",
      skipped: "ai-zh=missing URL, ai-en=timeout",
    });
    expect(reads).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reports both player failures without including exception text", async () => {
    const normalFetch = fetchImpl.getMockImplementation()!;
    fetchImpl.mockImplementation(async (url, options) => {
      if (String(url).includes("/wbi/")) throw new Error("request URL omitted");
      if (String(url).includes("/player/v2")) return new Response("", { status: 503 });
      return normalFetch(url, options);
    });
    expect(await choose(aiTracks)).toMatchObject({
      ok: false,
      error: "Bilibili player v2 after WBI network: HTTP 503",
    });
  });

  it("checks the alternate player response against the current part too", async () => {
    const normalFetch = fetchImpl.getMockImplementation()!;
    fetchImpl.mockImplementation(async (input, options) =>
      String(input).includes("/wbi/") ? Response.json({ code: -403 }) : normalFetch(input, options),
    );
    metadata = { code: 0, data: { cid: 1, subtitle: { subtitles: aiTracks } } };
    expect(await extractBilibiliTranscriptInTab(7, 10_000, href)).toMatchObject({
      ok: false,
      error: expect.stringContaining("CID mismatch"),
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it.each(["", "und"])(
    "uses the selected part's speech language for player language '%s'",
    async (language) => {
      href = `${videoUrl}?p=2`;
      view = {
        code: 0,
        data: {
          bvid: "BV1ipnr6cExW",
          pages: [
            { page: 1, cid: 1, asr_language: "eng" },
            { page: 2, cid, asr_language: "cmn" },
          ],
        },
      };
      expect(await choose([track("en"), track("zh-Hans")], language)).toMatchObject({
        ok: true,
        language: "zh-Hans",
        generated: false,
      });
    },
  );

  it("falls back to the next track after invalid cues without refreshing the list", async () => {
    const normalFetch = fetchImpl.getMockImplementation()!;
    fetchImpl.mockImplementation(async (input, options) =>
      String(input).includes("/zh?") ? Response.json({ body: [] }) : normalFetch(input, options),
    );
    expect(await choose(aiTracks)).toMatchObject({
      ok: true,
      language: "ai-en",
      skipped: "ai-zh=no valid cues",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it("rejects the wrong video even when the player echoes the requested CID", async () => {
    metadata = { code: 0, data: { bvid: "BV1111111111", cid, subtitle: { subtitles: aiTracks } } };
    expect(await extractBilibiliTranscriptInTab(7, 10_000, href)).toMatchObject({
      ok: false,
      error: "Bilibili player: BVID mismatch",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("uses the original AI language even if its URL is missing and flags are strings", async () => {
    expect(
      await choose([
        track("en"),
        track("zh-Hans"),
        { ...track("zh", ""), type: "1", ai_type: "0" },
        { ...track("en"), type: "1", ai_type: "1" },
      ]),
    ).toMatchObject({ ok: true, language: "zh-Hans", generated: false });
  });

  it("keeps human captions ahead of AI English even when the speech is English", async () => {
    expect(await choose([track("ai-en"), track("ja")], "eng")).toMatchObject({
      ok: true,
      language: "ja",
      generated: false,
    });
  });

  it("matches the player speech language to human captions across language codes", async () => {
    expect(await choose([track("en"), track("zh-Hans"), track("ai-zh")], "cmn")).toMatchObject({
      ok: true,
      language: "zh-Hans",
      generated: false,
    });
  });

  it("prefers the original AI track to a translated English track", async () => {
    expect(
      await choose([
        { ...track("ai-en"), ai_type: 1 },
        { ...track("ai-ja"), ai_type: 0 },
      ]),
    ).toMatchObject({ ok: true, language: "ai-ja", generated: true });
  });

  it("uses an unambiguous original AI language to rank human captions", async () => {
    expect(
      await choose([track("en"), track("ja"), { ...track("ja-JP"), type: 1, ai_type: 0 }]),
    ).toMatchObject({ ok: true, language: "ja", generated: false });
  });

  it("recognizes AI types and translations even without a language prefix", async () => {
    expect(
      await choose(
        [{ ...track("en"), ai_type: 1 }, { ...track("ja"), type: 1 }, track("fr")],
        "jpn",
      ),
    ).toMatchObject({ ok: true, language: "fr", generated: false });
  });

  it("uses English when original language evidence conflicts", async () => {
    expect(
      await choose([
        { ...track("ai-zh"), ai_type: 0 },
        { ...track("ai-ja"), ai_type: 0 },
        { ...track("ai-en"), ai_type: 1 },
      ]),
    ).toMatchObject({ ok: true, language: "ai-en" });
  });

  it.each(["", "ai-"])(
    "prefers English then preserves inventory order within %s tracks",
    async (prefix) => {
      const other = [track(prefix + "it"), track(prefix + "zh"), track(prefix + "fr")];
      expect(await choose([...other, track(prefix + "en-US")], "und")).toMatchObject({
        ok: true,
        language: prefix + "en-US",
      });
      expect(await choose(other, "invalid language")).toMatchObject({
        ok: true,
        language: prefix + "it",
      });
    },
  );

  it("exhausts human tracks before trying AI when the first URL has expired", async () => {
    const normalFetch = fetchImpl.getMockImplementation()!;
    fetchImpl.mockImplementation(async (url, options) =>
      String(url) === captionUrl
        ? new Response("expired", { status: 403 })
        : normalFetch(url, options),
    );
    expect(
      await choose([
        track("ai-en", captionUrl + "/ai"),
        track("de", captionUrl + "/de"),
        track("en"),
      ]),
    ).toMatchObject({ ok: true, language: "de" });
    expect(fetchImpl.mock.calls.slice(2).map(([url]) => url)).toEqual([
      captionUrl,
      captionUrl + "/de",
    ]);
  });

  it("tries another track when a signed caption URL has expired", async () => {
    metadata = {
      code: 0,
      data: { cid, subtitle: { subtitles: [track(), track("ai-zh", `${captionUrl}/zh`)] } },
    };
    const normalFetch = fetchImpl.getMockImplementation()!;
    fetchImpl.mockImplementation(async (url, options) =>
      String(url) === captionUrl
        ? new Response("expired", { status: 403 })
        : normalFetch(url, options),
    );
    expect(await extractBilibiliTranscriptInTab(7, 10_000, href)).toMatchObject({
      ok: true,
      language: "ai-zh",
    });
  });

  it("reports missing session captions without treating page descriptions as transcripts", async () => {
    metadata = { code: 0, data: { cid, subtitle: { subtitles: [] } } };
    expect(await extractBilibiliTranscriptInTab(7, 10_000, href)).toEqual({
      ok: false,
      reason: "failed",
      error: "No Bilibili caption tracks are available in this browser session.",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it.each([
    { code: 0, data: { bvid: "BV1111111111", pages: [{ page: 1, cid }] } },
    { code: -404 },
    { code: 0, data: { bvid: "BV1ipnr6cExW", pages: [{ page: 2, cid }] } },
    { code: 0, data: { bvid: "BV1ipnr6cExW", pages: [{ page: 1, cid: "invalid" }] } },
  ])("rejects mismatched or unavailable video identity: %j", async (payload) => {
    view = payload;
    expect(await extractBilibiliTranscriptInTab(7, 10_000, href)).toMatchObject({ ok: false });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("rejects caption metadata belonging to another CID", async () => {
    metadata = { code: 0, data: { cid: 1, subtitle: { subtitles: [track()] } } };
    expect(await extractBilibiliTranscriptInTab(7, 10_000, href)).toMatchObject({ ok: false });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it.each([`${videoUrl}?p=2`, videoUrl.replace("BV1ipnr6cExW", "BV1111111111")])(
    "rejects navigation to %s before injection",
    async (nextUrl) => {
      href = nextUrl;
      expect(await extractBilibiliTranscriptInTab(7, 10_000, videoUrl)).toMatchObject({
        ok: false,
      });
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );

  it.each([200, 403])(
    "cancels an oversized or failed caption response before fallback (%i)",
    async (status) => {
      const cancel = vi.fn();
      const normalFetch = fetchImpl.getMockImplementation()!;
      fetchImpl.mockImplementation(async (url, options) => {
        if (!String(url).includes("/zh?")) return normalFetch(url, options);
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(4_000_001));
          },
          cancel,
        });
        return new Response(body, { status });
      });
      expect(await choose(aiTracks, "cmn")).toMatchObject({
        ok: true,
        language: "ai-en",
        skipped: status === 200 ? "ai-zh=response too large" : "ai-zh=HTTP 403",
      });
      expect(cancel).toHaveBeenCalledOnce();
    },
  );

  it("rejects navigation while a caption response body is loading", async () => {
    const normalFetch = fetchImpl.getMockImplementation()!;
    fetchImpl.mockImplementation(async (url, options) => {
      if (String(url) !== captionUrl) return normalFetch(url, options);
      return new Response(
        new ReadableStream({
          pull(controller) {
            href = `${videoUrl}?p=2`;
            controller.enqueue(new TextEncoder().encode(JSON.stringify(captions)));
            controller.close();
          },
        }),
      );
    });
    expect(await extractBilibiliTranscriptInTab(7, 10_000, videoUrl)).toMatchObject({
      ok: false,
      reason: "stale",
    });
  });

  it("keeps readable edit-locked human tracks and requests legacy URLs only over HTTPS", async () => {
    expect(
      await choose([
        track(),
        { ...track("ja", "http://i0.hdslb.com/bfs/subtitle/test?part=2"), is_lock: true },
      ]),
    ).toMatchObject({ ok: true, language: "ja", generated: false });
    expect(fetchImpl.mock.calls.at(-1)?.[0]).toBe("https://i0.hdslb.com/bfs/subtitle/test?part=2");
  });

  it("skips missing, malformed, and untrusted caption URLs", async () => {
    metadata = {
      code: 0,
      data: {
        cid,
        subtitle: {
          subtitles: [
            { ...track("en", ""), is_lock: true },
            track("en", "https://evil.example/captions"),
            track("en", "http://aisubtitle.hdslb.com:8080/captions"),
            track("en", "http://evil.example/captions"),
            track("en", "ftp://i0.hdslb.com/captions"),
            track("en", "https://[invalid"),
            track("ai-zh", "//aisubtitle.hdslb.com/bfs/ai_subtitle/prod/chinese"),
          ],
        },
      },
    };
    expect(await extractBilibiliTranscriptInTab(7, 10_000, href)).toMatchObject({
      ok: true,
      language: "ai-zh",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it.each([
    { body: [] },
    {
      body: [
        { from: -1, to: 4, content: "bad" },
        { from: 1, to: 1, content: "bad" },
      ],
    },
    { elements: [{ content: "Danmaku" }] },
  ])("rejects empty/malformed captions and danmaku: %j", async (body) => {
    captions = body;
    expect(await extractBilibiliTranscriptInTab(7, 10_000, href)).toMatchObject({ ok: false });
  });

  it("clamps extracted and timestamped text", async () => {
    expect(await extractBilibiliTranscriptInTab(7, 35, href)).toMatchObject({
      ok: true,
      truncated: true,
    });
    const result = await extractBilibiliTranscriptInTab(7, 35, href);
    if (!result.ok) throw new Error(result.error);
    expect(result.text).toHaveLength(35);
    expect(result.transcriptTimedText).toHaveLength(35);
    expect(result.text.endsWith("[TRUNCATED]")).toBe(true);
  });

  it("reports failed tab injection", async () => {
    executeScript.mockRejectedValueOnce(new Error("cannot inject"));
    expect(await extractBilibiliTranscriptInTab(7, 10_000, href)).toMatchObject({ ok: false });
  });

  it.each(["https://evil.example/video/BV1ipnr6cExW/", `${videoUrl}?p=0`, `${videoUrl}?p=1&p=2`])(
    "does not inject on unsupported URLs: %s",
    async (url) => {
      expect(await extractBilibiliTranscriptInTab(7, 10_000, url)).toMatchObject({ ok: false });
      expect(executeScript).not.toHaveBeenCalled();
    },
  );
});

describe("Bilibili browser URL identity", () => {
  it("accepts a language path and preserves the part", () => {
    expect(
      parseBilibiliPageVideo("https://www.bilibili.com/en/video/BV1ipnr6cExW?p=2&tracking=1"),
    ).toMatchObject({ bvid: "BV1ipnr6cExW", part: 2 });
  });
  it.each([
    "https://bilibili.com.evil.example/video/BV1ipnr6cExW",
    "https://www.bilibili.com/video/av123",
    `${videoUrl}?p=-1`,
    `${videoUrl}?p=1.5`,
    `${videoUrl}?p=01`,
    `${videoUrl}?p=9007199254740992`,
  ])("rejects unsupported identity: %s", (url) => {
    expect(parseBilibiliPageVideo(url)).toBeNull();
  });
});
