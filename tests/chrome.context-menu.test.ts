import { describe, expect, it, vi } from "vitest";
import { createContextMenuController } from "../apps/chrome-extension/src/entrypoints/background/context-menu.js";

const tab = { id: 7, windowId: 3, url: "https://example.com/article" } as chrome.tabs.Tab;

function setup(open = false) {
  const session = { windowId: 3, panelOpen: open };
  const openPanel = vi.fn(async () => {});
  const getActiveTab = vi.fn(async () => tab);
  const summarize = vi.fn();
  const controller = createContextMenuController({
    openPanel,
    getSession: (windowId) => (windowId === session.windowId ? session : null),
    getActiveTab,
    canSummarizeUrl: (url) => Boolean(url?.startsWith("https://")),
    summarize,
  });
  return { controller, session, openPanel, getActiveTab, summarize };
}

describe("page context menu", () => {
  it("opens synchronously and waits for a cold panel before requesting one manual summary", async () => {
    const { controller, session, openPanel, summarize } = setup();
    controller.click(tab);
    expect(openPanel).toHaveBeenCalledWith(3);
    await Promise.resolve();
    expect(summarize).not.toHaveBeenCalled();
    session.panelOpen = true;
    expect(controller.consume(session)).toBe(true);
    expect(controller.consume(session)).toBe(false);
    await Promise.resolve();
    expect(summarize).toHaveBeenCalledExactlyOnceWith(
      session,
      expect.objectContaining({ id: 7, url: tab.url }),
    );
  });

  it("summarizes an already open panel without waiting for another ready event", async () => {
    const { controller, session, summarize } = setup(true);
    controller.click(tab);
    await vi.waitFor(() => expect(summarize).toHaveBeenCalledTimes(1));
    expect(controller.consume(session)).toBe(false);
  });

  it.each([
    { ...tab, id: 8 },
    { ...tab, url: "https://example.com/another" },
  ])("does not summarize a changed tab or document", async (active) => {
    const { controller, session, getActiveTab, summarize } = setup();
    const summarizeNormally = vi.fn();
    getActiveTab.mockResolvedValue(active);
    controller.click(tab);
    session.panelOpen = true;
    controller.consume(session, summarizeNormally);
    await Promise.resolve();
    expect(summarize).not.toHaveBeenCalled();
    expect(summarizeNormally).toHaveBeenCalledOnce();
  });

  it("ignores unsupported pages and clears a rejected panel open", async () => {
    const { controller, session, openPanel, summarize } = setup();
    controller.click({ ...tab, url: "chrome://settings" });
    expect(openPanel).not.toHaveBeenCalled();
    openPanel.mockRejectedValue(new Error("cannot open"));
    controller.click(tab);
    await Promise.resolve();
    expect(controller.consume(session)).toBe(false);
    expect(summarize).not.toHaveBeenCalled();
  });

  it("forgets removed tabs and expires abandoned requests", () => {
    const session = { windowId: 3, panelOpen: false };
    let now = 0;
    const controller = createContextMenuController({
      openPanel: () => new Promise<void>(() => {}),
      getSession: () => session,
      getActiveTab: async () => tab,
      canSummarizeUrl: () => true,
      summarize: vi.fn(),
      now: () => now,
    });
    controller.click(tab);
    controller.forgetTab(tab.id!);
    expect(controller.consume(session)).toBe(false);
    controller.click(tab);
    now = 30_001;
    expect(controller.consume(session)).toBe(false);
  });
});
