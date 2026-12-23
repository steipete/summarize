import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, expect } from "@playwright/test";
import {
  getExtensionPath,
  openExtensionPage,
  seedSettings,
  activateTabByUrl,
  sendPanelMessage,
  waitForExtractReady,
  injectContentScript,
} from "../tests/helpers/extension-harness.ts";
import { applySlidesPayload, getPanelSummaryMarkdown } from "../tests/helpers/panel-hooks.ts";
import llama from "./llama.json" with { type: "json" };

const root = resolve(import.meta.dirname, "../../..");
const extension = getExtensionPath("chromium");
const articleUrl = "https://en.wikipedia.org/w/index.php?title=Llama&oldid=1391460331";
const provider = "http://127.0.0.1:18931/v1";
const videoUrl =
  "https://assets.science.nasa.gov/content/dam/science/cds/svs/a000000/a004600/a004619/moontour_720p30.mp4";
const home = mkdtempSync(join(tmpdir(), "summarize-docs-"));
const env = { HOME: home, TMPDIR: home, PATH: process.env.PATH };
const settings = {
  daemonPort: "18932",
  autoSummarize: false,
  daemonHintDismissed: true,
  colorScheme: "mint",
};
const png = (bytes) => "data:image/png;base64," + bytes.toString("base64");

async function extractSlides() {
  const video = join(home, "Tour of the Moon.mp4");
  const response = await fetch(videoUrl);
  if (!response.ok) throw Error(`NASA download failed (${response.status})`);
  const bytes = Buffer.from(await response.arrayBuffer());
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(
    "8df6f7dfe89bdba00743ca64d567c18264541c38d3848f060c52a0b0ad1a33c3",
  );
  writeFileSync(video, bytes);
  execFileSync(
    process.execPath,
    [
      "--import",
      join(root, "scripts/register-typescript.mjs"),
      join(root, "src/cli.ts"),
      video,
      "--slides",
      "--extract",
      "--slides-max",
      "8",
      "--slides-dir",
      "frames",
      "--metrics",
      "off",
      "--plain",
    ],
    { cwd: home, env, stdio: "inherit" },
  );
  const frames = join(home, "frames", readdirSync(join(home, "frames"))[0]);
  const { slides } = JSON.parse(readFileSync(join(frames, "slides.json"), "utf8"));
  expect(slides).toHaveLength(6);
  return {
    video,
    slides: slides.map(({ index, timestamp, imagePath }) => ({
      index,
      timestamp,
      imageUrl: png(readFileSync(join(frames, imagePath))),
      ocrText: null,
    })),
  };
}

async function showArticle(harness, page, panel) {
  const response = await page.goto(articleUrl);
  expect(response.ok()).toBe(true);
  await expect(page.locator("#firstHeading")).toHaveText("Llama");
  await page.addStyleTag({ content: "#contentSub, #siteNotice, #centralNotice {display:none}" });
  await page.locator('.infobox img[src*="Vernagt"]').evaluate((img) => img.decode());
  await activateTabByUrl(harness, articleUrl);
  await injectContentScript(harness, "content-scripts/extract.js", articleUrl);
  await waitForExtractReady(harness, articleUrl);
  await sendPanelMessage(panel, { type: "panel:summarize", refresh: true });
  await expect.poll(() => getPanelSummaryMarkdown(panel)).toBe(llama.summary);
  await panel.locator("#chatInput").fill(llama.question);
  await panel.locator("#chatSend").click();
  await expect(panel.locator("#chatMessages")).toContainText(llama.answer);
  await panel.mouse.move(1, 1);
  await panel.locator("#chatInput").blur();
  await panel.addStyleTag({ content: "#metrics,#chatContextStatus{display:none!important}" });
  await expect(panel.locator("#render")).toBeInViewport({ ratio: 1 });
  await expect(panel.locator("#chatMessages")).toBeInViewport({ ratio: 1 });
}

async function showSlides(harness, page, { video, slides }) {
  await page.goto(pathToFileURL(video).href);
  // Pause on the colorful South Pole-Aitken elevation map.
  const basin = slides.find((slide) => Math.floor(slide.timestamp) === 93);
  if (!basin) {
    throw new Error("Expected the 1:33 basin slide. Check FFmpeg and the extracted timeline.");
  }
  await page.locator("video").evaluate((player) => {
    player.pause();
    player.controls = false; // Keep NASA’s coordinates and scale bar visible.
  });
  await activateTabByUrl(harness, page.url());
  const panel = await openExtensionPage(harness, "sidepanel.html", "#title");
  await panel.setViewportSize({ width: 380, height: page.viewportSize().height });
  await expect(panel.locator("#title")).toHaveText("Tour of the Moon.mp4");
  await activateTabByUrl(harness, page.url());
  await applySlidesPayload(panel, {
    sourceUrl: page.url(),
    sourceKind: "direct",
    sourceId: "moontour",
    ocrAvailable: false,
    slides,
    // Excerpts from NASA's separate English caption track for the narrated edition.
    transcriptTimedText: [
      "[00:11] The Moon. It’s our nearest neighbor in space, and data we gather from its features can tell us a lot about the rest of our solar system.",
      "[00:57] Our next location receives little direct sunlight and has some of the coldest recorded temperatures in the solar system – the South Pole.",
    ].join("\n"),
  });
  const cards = panel.locator(".slideGallery__item");
  for (const index of [0, 1]) {
    await expect(cards.nth(index).locator("img")).toHaveAttribute("data-loaded", "true");
  }
  await expect(panel.locator(".slideGallery__text").first()).toHaveText(/solar system\.$/);
  await expect(panel.locator(".slideGallery__text").nth(1)).toContainText("South Pole.");
  const bottom = await cards.nth(1).evaluate((card) => card.getBoundingClientRect().bottom);
  const height = Math.ceil(bottom / 4) * 4 + 8;
  for (const tab of [page, panel]) {
    await tab.setViewportSize({ width: tab.viewportSize().width, height });
  }
  // In background tabs currentTime can change before Chromium paints the requested frame.
  await page.bringToFront();
  await page.locator("video").evaluate((player, time) => {
    const painted = (_, frame) => {
      if (Math.abs(frame.mediaTime - time) < 0.05) player.dataset.ready = "true";
      else player.requestVideoFrameCallback(painted);
    };
    player.requestVideoFrameCallback(painted);
    player.currentTime = time;
  }, basin.timestamp);
  await expect(page.locator("video")).toHaveAttribute("data-ready", "true");
  return panel;
}

// Playwright captures web contents only. Join the two native-resolution views in a neutral frame.
async function capture(page, panel, name, address) {
  const still =
    name === "youtube-slides" ? await page.screenshot({ animations: "disabled" }) : null;
  const frame = await page.context().newPage();
  const { width, height } = page.viewportSize();
  const sidebar = panel.viewportSize().width;
  await frame.setViewportSize({ width: width + sidebar, height: height + 48 });
  for (const theme of ["light", "dark"]) {
    for (const tab of [page, panel, frame]) await tab.emulateMedia({ colorScheme: theme });
    if (name === "summarize-extension") {
      await page.evaluate(
        (mode) =>
          document.documentElement.classList.replace(
            "skin-theme-clientpref-day",
            "skin-theme-clientpref-" + mode,
          ),
        theme === "dark" ? "night" : "day",
      );
    }
    const left = still ?? (await page.screenshot({ animations: "disabled" }));
    const right = await panel.screenshot({ animations: "disabled" });
    await frame.setContent(`<!doctype html><style>
      :root{color-scheme:light dark}
      body{margin:0;display:grid;grid-template-columns:${width}px 1fr;background:light-dark(#f6f5f0,#202328);color:light-dark(#343a40,#e5e7eb);font:14px system-ui}
      header,aside{height:48px;display:flex;align-items:center;gap:12px;padding:0 18px}
      span{flex:1;background:light-dark(white,#31353b);border-radius:18px;padding:6px 16px}
      aside{font-weight:600}
      aside,section{box-shadow:-1px 0 light-dark(#d8dedb,#454c50)}
      section img{display:block;width:100%}
      </style>
      <header><svg width="84" height="20" viewBox="0 0 84 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M9 4l-6 6 6 6M3 10h13M41 4l6 6-6 6M47 10H34M80 8a7 7 0 1 0 0 5M80 3v5h-5"/></svg><span>${address}</span></header>
      <aside><img width="22" height="22" src="${png(readFileSync(join(extension, "assets/icon-48.png")))}">Summarize</aside>
      <section><img src="${png(left)}"></section><section><img src="${png(right)}"></section>`);
    const path = join(root, "docs/assets", name + (theme === "dark" ? "-dark" : "") + ".png");
    const input = await frame.screenshot();
    const output = execFileSync("pngquant", ["--strip", "--speed", "2", "-"], {
      input,
      env,
      maxBuffer: 4 * 1024 * 1024,
    });
    writeFileSync(path, output);
  }
  await frame.close();
}

async function render(context, video) {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const harness = {
    context,
    extensionId: new URL(worker.url()).host,
    browser: "chromium",
    pageErrors: [],
    consoleErrors: [],
  };
  await context.route(/^https?:/, (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (
      url.href === articleUrl ||
      (["image", "stylesheet", "font"].includes(req.resourceType()) &&
        ["en.wikipedia.org", "upload.wikimedia.org", "thumb.wikimedia.org"].includes(url.hostname))
    ) {
      return route.continue();
    }
    return route.abort();
  });
  await seedSettings(harness, {
    ...settings,
    summaryRuntime: "direct",
    provider: "openai",
    providerApiKeys: { openai: "fixture" },
    providerBaseUrls: { openai: provider },
    model: "auto",
    chatEnabled: true,
    fontSize: 16,
    length: "short",
  });
  const replies = [llama.summary, llama.answer];
  await context.route(provider + "/chat/completions", (route) => {
    const text = replies.shift();
    if (!text) return route.abort();
    return route.fulfill({
      contentType: "text/event-stream",
      body: `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`,
    });
  });

  const page = await context.newPage();
  const panel = await openExtensionPage(harness, "sidepanel.html", "#title");
  await panel.setViewportSize({ width: 448, height: page.viewportSize().height });
  await showArticle(harness, page, panel);
  await capture(page, panel, "summarize-extension", "en.wikipedia.org/wiki/Llama");
  await panel.close();
  await page.setViewportSize({ width: 976, height: 760 });
  await seedSettings(harness, { ...settings, length: "medium" });
  const gallery = await showSlides(harness, page, video);
  await capture(page, gallery, "youtube-slides", "NASA / Tour of the Moon.mp4");
  expect(harness.pageErrors).toEqual([]);
}

try {
  if (!existsSync(chromium.executablePath())) {
    execFileSync(
      "pnpm",
      ["-C", "apps/chrome-extension", "exec", "playwright", "install", "chromium", "--no-shell"],
      {
        cwd: root,
        env: { ...process.env, PLAYWRIGHT_SKIP_BROWSER_GC: "1" },
        stdio: "inherit",
      },
    );
  }
  const video = await extractSlides();
  const context = await chromium.launchPersistentContext(join(home, "profile"), {
    channel: "chromium",
    headless: true,
    env,
    locale: "en-US",
    colorScheme: "light",
    reducedMotion: "reduce",
    viewport: { width: 800, height: 832 },
    deviceScaleFactor: 1.25,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  try {
    await render(context, video);
  } finally {
    await context.close();
  }
} finally {
  rmSync(home, { recursive: true, force: true });
}
