import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  defaultSettings,
  loadSettings,
  patchSettings,
  saveSettings,
} from "../apps/chrome-extension/src/lib/settings.js";
import { installChromeStorage } from "./helpers/chrome-storage.js";

describe("chrome/settings", () => {
  let storage: Record<string, unknown>;

  beforeEach(() => {
    storage = {};
    installChromeStorage(storage, "local");
  });

  it("loads defaults when storage is empty", async () => {
    const s = await loadSettings();
    expect(s).toEqual({
      ...defaultSettings,
      daemonAllowed: true,
      daemonManaged: false,
    });
    expect(s.length).toBe("long");
  });

  it("reads callback storage when no promise is returned", async () => {
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: (key: string, callback: (result: unknown) => void) =>
            queueMicrotask(() => callback({ [key]: { language: "  French  " } })),
        },
      },
    });
    try {
      expect((await loadSettings()).language).toBe("French");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("prioritizes explicit settings over legacy fields and rejects invalid booleans", async () => {
    storage.settings = {
      slideRuntime: "browser",
      daemonlessSlides: false,
      autoCliOrder: ["pi", null, " GemIni,pi"],
      magicCliOrder: "claude",
      autoCliFallback: false,
      magicCliAuto: true,
      slidesParallel: 0,
      hoverSummaries: "false",
      automationEnabled: "true",
      hoverPrompt: "  custom  ",
      promptOverride: " ",
    };
    expect(await loadSettings()).toMatchObject({
      slideRuntime: "browser",
      summaryRuntime: "direct",
      autoCliOrder: "pi,gemini",
      autoCliFallback: false,
      slidesParallel: true,
      hoverSummaries: false,
      automationEnabled: false,
      hoverPrompt: "  custom  ",
      promptOverride: " ",
    });
  });

  it("keeps migrations on load and preserves unknown fields without persisting policy", async () => {
    storage.settings = {
      summaryRuntime: "browser",
      daemonlessSlides: false,
      magicCliAuto: false,
      magicCliOrder: " PI,claude ",
      futureOption: { enabled: true },
    };
    const loaded = await loadSettings();
    expect(loaded).toMatchObject({
      model: "browser/gemini-nano",
      summaryRuntime: "direct",
      slideRuntime: "daemon",
      autoCliFallback: false,
      autoCliOrder: "pi,claude",
      futureOption: { enabled: true },
    });
    await saveSettings(loaded);
    const stored = storage.settings as Record<string, unknown>;
    expect(stored.futureOption).toEqual({ enabled: true });
    expect(stored).not.toHaveProperty("daemonAllowed");
    expect(stored).not.toHaveProperty("daemonManaged");
    expect(await loadSettings()).toEqual(loaded);
  });

  it("normalizes model/length/language on save", async () => {
    await saveSettings({
      ...defaultSettings,
      token: "t",
      model: "Auto",
      length: "S",
      language: " German ",
    });

    const expected = { model: "auto", length: "short", language: "German" };
    expect(storage.settings).toMatchObject(expected);
    expect(await loadSettings()).toMatchObject(expected);
  });

  it("persists and normalizes the extension interface locale", async () => {
    await patchSettings({ uiLocale: "tr" });
    expect((await loadSettings()).uiLocale).toBe("tr");

    storage.settings = { uiLocale: "fr" };
    expect((await loadSettings()).uiLocale).toBe("fr");
  });

  it("uses browser negotiation for missing settings and preserves explicit English", async () => {
    storage.settings = { model: "auto", language: "tr", token: "legacy" };
    expect((await loadSettings()).uiLocale).toBe("auto");
    await patchSettings({ length: "short" });
    expect((await loadSettings()).uiLocale).toBe("auto");
    await patchSettings({ uiLocale: "en" });
    expect((await loadSettings()).uiLocale).toBe("en");
    expect((await loadSettings()).language).toBe("tr");
  });

  it("patches settings and persists them", async () => {
    await patchSettings({ token: "x", length: "20k", language: "en" });
    const loaded = await loadSettings();
    expect(loaded.token).toBe("x");
    expect(loaded.length).toBe("20k");
    expect(loaded.language).toBe("en");
  });

  it("persists slide OCR preference", async () => {
    await patchSettings({ slidesOcrEnabled: true });
    const loaded = await loadSettings();
    expect(loaded.slidesOcrEnabled).toBe(true);
  });

  it("persists daemon hint dismissal", async () => {
    await patchSettings({ daemonHintDismissed: true });
    expect((await loadSettings()).daemonHintDismissed).toBe(true);

    storage.settings = { daemonHintDismissed: "yes" };
    expect((await loadSettings()).daemonHintDismissed).toBe(false);
  });

  it("normalizes slide runtime preferences", async () => {
    await patchSettings({ slideRuntime: "daemon" });
    expect((await loadSettings()).slideRuntime).toBe("daemon");

    storage.settings = { slideRuntime: "browser" };
    expect((await loadSettings()).slideRuntime).toBe("browser");

    storage.settings = { slideRuntime: "native" };
    expect((await loadSettings()).slideRuntime).toBe(defaultSettings.slideRuntime);
  });

  it("migrates the legacy daemonless slide preference", async () => {
    storage.settings = { daemonlessSlides: false };
    expect((await loadSettings()).slideRuntime).toBe("daemon");

    storage.settings = { daemonlessSlides: true };
    expect((await loadSettings()).slideRuntime).toBe("browser");
  });

  it("migrates the old browser AI runtime to Direct with Gemini Nano selected", async () => {
    storage.settings = { summaryRuntime: "browser", model: "auto" };

    const loaded = await loadSettings();
    expect(loaded.summaryRuntime).toBe("direct");
    expect(loaded.model).toBe("browser/gemini-nano");
  });

  it("normalizes advanced overrides on save", async () => {
    await saveSettings({
      ...defaultSettings,
      requestMode: "URL",
      firecrawlMode: "Always",
      markdownMode: "LLM",
      preprocessMode: "AUTO",
      youtubeMode: "No-Auto",
      timeout: " 90s ",
      retries: 3.9,
      maxOutputTokens: " 2k ",
    });

    const expected = {
      requestMode: "url",
      firecrawlMode: "always",
      markdownMode: "llm",
      preprocessMode: "auto",
      youtubeMode: "no-auto",
      timeout: "90s",
      retries: 3,
      maxOutputTokens: "2k",
    };
    expect(storage.settings).toMatchObject(expected);
    expect(await loadSettings()).toMatchObject(expected);
  });

  it("drops invalid advanced numeric settings", async () => {
    await saveSettings({
      ...defaultSettings,
      maxChars: Number.NaN,
      timeout: "soon",
      maxOutputTokens: "8",
      fontSize: 99,
    });

    const raw = storage.settings as Record<string, unknown>;
    expect(raw.maxChars).toBe(defaultSettings.maxChars);
    expect(raw.timeout).toBe(defaultSettings.timeout);
    expect(raw.maxOutputTokens).toBe(defaultSettings.maxOutputTokens);
    expect(raw.fontSize).toBe(defaultSettings.fontSize);
  });

  it("normalizes numeric settings loaded from storage", async () => {
    storage.settings = {
      maxChars: "40000",
      timeout: "1.5m",
      maxOutputTokens: "1.5k",
      fontSize: "15.4",
    };

    const loaded = await loadSettings();
    expect(loaded.maxChars).toBe(40_000);
    expect(loaded.timeout).toBe("1.5m");
    expect(loaded.maxOutputTokens).toBe("1.5k");
    expect(loaded.fontSize).toBe(15);
  });

  it("normalizes auto CLI fallback settings", async () => {
    await saveSettings({
      ...defaultSettings,
      autoCliFallback: false,
      autoCliOrder:
        " GeMiNi,openclaw,opencode,copilot,agy,pi,devin,grok,unknown,CLAUDE,gemini,COPILOT ",
    });

    const raw = storage.settings as Record<string, unknown>;
    expect(raw.autoCliFallback).toBe(false);
    expect(raw.autoCliOrder).toBe("gemini,openclaw,opencode,copilot,agy,pi,devin,grok,claude");

    const loaded = await loadSettings();
    expect(loaded.autoCliFallback).toBe(false);
    expect(loaded.autoCliOrder).toBe("gemini,openclaw,opencode,copilot,agy,pi,devin,grok,claude");
  });
});
