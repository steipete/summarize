import { expect } from "@playwright/test";
import { test } from "./helpers/extension-fixtures";
import {
  activateTabByUrl,
  buildUiState,
  getActiveTabId,
  getBackground,
  openExtensionPage,
  seedSettings,
  sendBgMessage,
  sendPanelMessage,
  waitForActiveTabUrl,
  waitForPanelPort,
} from "./helpers/extension-harness";
import {
  getPanelModel,
  getPanelSummaryMarkdown,
  waitForSettingsHydratedHook,
} from "./helpers/panel-hooks";

const aiTracks = ["en", "ja", "zh", "ko", "fr"].map((language) => ({
  lan: `ai-${language}`,
  type: 1,
  ai_type: language === "zh" ? 0 : 1,
  subtitle_url: `//aisubtitle.hdslb.com/bfs/ai_subtitle/prod/${language}?part=1`,
}));

for (const scenario of [
  "human on part 2",
  "original AI",
  "stalled original",
  "invalid AI bodies",
] as const) {
  test(`Bilibili side panel without a daemon: ${scenario}`, async ({ harness }) => {
    const multipart = scenario === "human on part 2";
    const url = "https://www.bilibili.com/video/BV1ipnr6cExW/" + (multipart ? "?p=2" : "");
    const metadataRequests: string[] = [];
    const headers = {
      "content-type": "application/json",
      "access-control-allow-origin": "https://www.bilibili.com",
      "access-control-allow-credentials": "true",
    };
    const videoData = {
      bvid: "BV1ipnr6cExW",
      pages: multipart
        ? [
            { page: 1, cid: 1 },
            { page: 2, cid: 42932375196, duration: 567 },
          ]
        : [{ page: 1, cid: 42932375196, duration: 567 }],
    };
    await harness.context.route("https://www.bilibili.com/**", async (route) => {
      const initial = multipart
        ? ""
        : `<script>window.__INITIAL_STATE__ = ${JSON.stringify({ videoData })}</script>`;
      await route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><title>Bilibili caption fixture</title>${initial}<article>Page description is not a transcript.</article><video></video>`,
      });
    });
    await harness.context.route("https://api.bilibili.com/**", async (route) => {
      const requestUrl = new URL(route.request().url());
      metadataRequests.push(requestUrl.pathname + requestUrl.search);
      if (requestUrl.pathname === "/x/web-interface/view") {
        await route.fulfill({ headers, json: { code: 0, data: videoData } });
        return;
      }
      const subtitles = multipart
        ? [
            aiTracks[0],
            { lan: "en", type: 0, subtitle_url: "//i0.hdslb.com/bfs/subtitle/english" },
            { lan: "zh-Hans", type: 0, subtitle_url: "//i0.hdslb.com/bfs/subtitle/original" },
          ]
        : aiTracks;
      await route.fulfill({
        headers,
        json: { code: 0, data: { cid: 42932375196, asr_language: "cmn", subtitle: { subtitles } } },
      });
    });
    const captionRequests: string[] = [];
    await harness.context.route("https://*.hdslb.com/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      captionRequests.push(path);
      if (scenario === "stalled original" && path.endsWith("/zh")) return;
      await route.fulfill({
        headers: { "access-control-allow-origin": "*" },
        json: {
          body:
            scenario === "invalid AI bodies"
              ? []
              : [
                  { from: 1.16, to: 2.96, content: "Selected part caption evidence." },
                  { from: 562, to: 562.8, content: "Final caption evidence." },
                ],
        },
      });
    });
    await seedSettings(harness, {
      token: "",
      model: "browser/gemini-nano",
      autoSummarize: false,
      extendedLogging: true,
      slidesEnabled: false,
    });
    const content = await harness.context.newPage();
    await content.goto(url, { waitUntil: "domcontentloaded" });
    const panel = await openExtensionPage(harness, "sidepanel.html", "#title", () => {
      Object.defineProperty(globalThis, "Summarizer", {
        configurable: true,
        value: {
          availability: async () => "available",
          create: async () => ({
            inputQuota: 10_000,
            measureInputUsage: async (input: string) => input.length,
            summarize: async (input: string) =>
              input.includes("Selected part caption evidence.") &&
              input.includes("Final caption evidence.") &&
              !input.includes("Page description")
                ? "* Summary from timed captions"
                : "* Wrong summary input",
          }),
        },
      });
    });
    await waitForPanelPort(panel);
    await waitForSettingsHydratedHook(panel);
    await activateTabByUrl(harness, url);
    await waitForActiveTabUrl(harness, url);
    const tabId = await getActiveTabId(harness);
    await sendBgMessage(harness, {
      type: "ui:state",
      state: buildUiState({
        tab: { id: tabId, url, title: "Bilibili caption fixture" },
        media: { hasVideo: true, hasAudio: true, hasCaptions: false },
        settings: { autoSummarize: false, slidesEnabled: false, tokenPresent: false },
      }),
    });
    const background = await getBackground(harness);
    // Observe the log write before other extension contexts flush their own batches.
    const log = await background.evaluateHandle(() => {
      const result: { event?: Record<string, unknown> } = {};
      chrome.storage.session.onChanged.addListener((changes) => {
        const lines = changes["summarize:extension-logs"]?.newValue as string[] | undefined;
        result.event ??= lines
          ?.map((line) => JSON.parse(line))
          .find((entry) => entry.event === "extract:bilibili:captions");
      });
      return result;
    });
    const diagnostic = () => log.evaluate((result) => result.event);
    await sendPanelMessage(panel, { type: "panel:summarize", refresh: true });
    const player = "/x/player/wbi/v2?bvid=BV1ipnr6cExW&cid=42932375196";
    const aiPath = "/bfs/ai_subtitle/prod/";
    if (scenario === "invalid AI bodies") {
      await expect.poll(diagnostic).toMatchObject({
        ok: false,
        error: expect.stringContaining("ai-zh=no valid cues, ai-en=no valid cues"),
      });
      expect(JSON.stringify(await diagnostic())).not.toMatch(/hdslb|part=|https:/);
      expect(captionRequests).toHaveLength(5);
      return;
    }
    await expect.poll(() => getPanelModel(panel)).toBe("Gemini Nano");
    await expect
      .poll(() => getPanelSummaryMarkdown(panel))
      .toContain("Summary from timed captions");
    await expect.poll(() => getPanelSummaryMarkdown(panel)).toContain("9:22");
    const fallback = scenario === "stalled original";
    await expect.poll(diagnostic).toMatchObject({
      ok: true,
      generated: !multipart,
      language: multipart ? "zh-Hans" : fallback ? "ai-en" : "ai-zh",
      ...(fallback ? { skipped: "ai-zh=timeout" } : {}),
    });
    expect(captionRequests).toEqual(
      multipart
        ? ["/bfs/subtitle/original"]
        : fallback
          ? [aiPath + "zh", aiPath + "en"]
          : [aiPath + "zh"],
    );
    expect(metadataRequests).toEqual(
      multipart ? ["/x/web-interface/view?bvid=BV1ipnr6cExW", player] : [player],
    );
  });
}
