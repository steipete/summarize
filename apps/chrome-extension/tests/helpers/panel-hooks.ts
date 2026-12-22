import type { Page } from "@playwright/test";
import type { SseSlidesData } from "@steipete/summarize-core/runtime";
import type { SidepanelTestHooks } from "../../src/entrypoints/sidepanel/test-hooks";

declare const window: Window & { __summarizeTestHooks?: SidepanelTestHooks };

export function getPanelPhase(page: Page) {
  return page.evaluate(() => window.__summarizeTestHooks?.getPhase?.() ?? null);
}

export function getPanelSummaryMarkdown(page: Page) {
  return page.evaluate(() => window.__summarizeTestHooks?.getSummaryMarkdown?.() ?? "");
}

export function getPanelModel(page: Page) {
  return page.evaluate(() => window.__summarizeTestHooks?.getModel?.() ?? null);
}

export function getPanelSlidesTimeline(page: Page) {
  return page.evaluate(() => window.__summarizeTestHooks?.getSlidesTimeline?.() ?? []);
}

export function getPanelTranscriptTimedText(page: Page) {
  return page.evaluate(() => window.__summarizeTestHooks?.getTranscriptTimedText?.() ?? null);
}

export function getPanelSlidesSummaryMarkdown(page: Page) {
  return page.evaluate(() => window.__summarizeTestHooks?.getSlidesSummaryMarkdown?.() ?? "");
}

export function getPanelSlidesSummaryComplete(page: Page) {
  return page.evaluate(() => window.__summarizeTestHooks?.getSlidesSummaryComplete?.() ?? false);
}

export function getPanelSlidesSummaryModel(page: Page) {
  return page.evaluate(() => window.__summarizeTestHooks?.getSlidesSummaryModel?.() ?? null);
}

export function getPanelSlideDescriptions(page: Page) {
  return page.evaluate(() => window.__summarizeTestHooks?.getSlideDescriptions?.() ?? []);
}

export function getPanelSlideSummaryEntries(page: Page) {
  return page.evaluate(() => window.__summarizeTestHooks?.getSlideSummaryEntries?.() ?? []);
}

export function getPanelSlideTitleEntries(page: Page) {
  return page.evaluate(() => window.__summarizeTestHooks?.getSlideTitleEntries?.() ?? []);
}

export async function waitForApplySlidesHook(page: Page) {
  await page.waitForFunction(() => Boolean(window.__summarizeTestHooks?.applySlidesPayload), null, {
    timeout: 5_000,
  });
}

export async function waitForSlidesRuntimeHooks(page: Page) {
  await page.waitForFunction(
    () => {
      const hooks = window.__summarizeTestHooks;
      return (
        typeof hooks?.applySlidesPayload === "function" &&
        typeof hooks?.applyBgMessage === "function" &&
        typeof hooks?.applySummaryMarkdown === "function" &&
        typeof hooks?.applySlidesSummaryMarkdown === "function" &&
        typeof hooks?.getSlidesSummaryMarkdown === "function"
      );
    },
    null,
    { timeout: 10_000 },
  );
}

export async function waitForTranscriptTimedTextHook(page: Page) {
  await page.waitForFunction(
    () => {
      const hooks = window.__summarizeTestHooks;
      return (
        typeof hooks?.getTranscriptTimedText === "function" &&
        typeof hooks?.setTranscriptTimedText === "function"
      );
    },
    null,
    { timeout: 5_000 },
  );
}

export async function waitForSettingsHydratedHook(page: Page) {
  await page.waitForFunction(
    () => {
      const hooks = window.__summarizeTestHooks;
      return (
        typeof hooks?.getSettingsHydrated === "function" &&
        typeof hooks?.getChatEnabled === "function" &&
        hooks.getSettingsHydrated() === true
      );
    },
    null,
    { timeout: 5_000 },
  );
}

export async function waitForChatEnabled(page: Page, expected: boolean) {
  await page.waitForFunction(
    (target) => window.__summarizeTestHooks?.getChatEnabled?.() === target,
    expected,
    { timeout: 5_000 },
  );
}

export async function applySlidesPayload(page: Page, payload: SseSlidesData) {
  await page.evaluate((value) => {
    window.__summarizeTestHooks?.applySlidesPayload?.(value);
  }, payload);
}
