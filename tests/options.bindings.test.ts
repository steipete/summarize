// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { bindOptionsInputs } from "../apps/chrome-extension/src/entrypoints/options/bindings.js";
import { getOptionsElements } from "../apps/chrome-extension/src/entrypoints/options/elements.js";

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it("refreshes model presets from either model control without involving the language controls", () => {
  const html = readFileSync("apps/chrome-extension/src/entrypoints/options/index.html", "utf8");
  const page = new DOMParser().parseFromString(html, "text/html");
  page.querySelector("script")?.remove();
  document.body.innerHTML = page.body.innerHTML;
  const elements = getOptionsElements();
  const refreshModelsIfStale = vi.fn();
  const scheduleAutoSave = vi.fn();
  const viewer = {
    refresh: vi.fn(),
    startAuto: vi.fn(),
    stopAuto: vi.fn(),
    handleTokenChanged: vi.fn(),
    handleTabActivated: vi.fn(),
    handleTabDeactivated: vi.fn(),
    render: vi.fn(),
  };
  bindOptionsInputs({
    elements,
    refreshModelsIfStale,
    scheduleAutoSave,
    saveNow: vi.fn(),
    checkDaemonStatus: vi.fn(),
    copyToken: vi.fn(),
    modelPresets: { refreshPresets: vi.fn() },
    logsViewer: viewer,
    processesViewer: viewer,
    defaultHoverPrompt: "",
  });
  for (const event of ["focus", "pointerdown"]) {
    for (const input of [
      elements.modelPresetEl,
      elements.modelCustomEl,
      elements.languagePresetEl,
      elements.languageCustomEl,
    ]) {
      input.dispatchEvent(new Event(event));
    }
  }
  expect(refreshModelsIfStale.mock.calls.map(([event]) => event.target)).toEqual([
    elements.modelPresetEl,
    elements.modelCustomEl,
    elements.modelPresetEl,
    elements.modelCustomEl,
  ]);
  for (const input of [elements.timeoutEl, elements.fontFamilyEl, elements.retriesEl]) {
    input.dispatchEvent(new Event("input"));
  }
  expect(scheduleAutoSave.mock.calls).toEqual([[400], [600], [300]]);
});
