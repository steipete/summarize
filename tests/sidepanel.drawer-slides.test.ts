// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { createDrawerControls } from "../apps/chrome-extension/src/entrypoints/sidepanel/drawer-controls";
import { createSlidesRenderer } from "../apps/chrome-extension/src/entrypoints/sidepanel/slides-renderer";

it.each(["strip", "gallery"] as const)(
  "renders the full gallery only for enabled video slides (preference %s)",
  (preferredLayout) => {
    const hostEl = document.createElement("div");
    const slides = Array.from({ length: 15 }, (_, index) => ({
      index,
      timestamp: index * 10,
      imageUrl: "",
    }));
    for (const slidesEnabled of [false, true]) {
      for (const inputMode of ["page", "video"] as const) {
        hostEl.replaceChildren();
        const renderer = createSlidesRenderer({
          hostEl,
          markdownHostEl: document.createElement("article"),
          getState: () => ({
            preferredLayout,
            slidesEnabled,
            inputMode,
            slides: {
              sourceId: "s",
              sourceKind: "direct",
              sourceUrl: "https://example.com",
              ocrAvailable: false,
              slides,
            },
            descriptions: new Map([[0, "description"]]),
            titles: new Map(),
          }),
          ensureDescriptions: vi.fn(),
          onSeek: vi.fn(),
          updateThumb: vi.fn(),
          updateMeta: vi.fn(),
        });
        renderer.forceRender();
        expect(hostEl.querySelector(".slideStrip")).toBeNull();
        expect(hostEl.querySelectorAll(".slideGallery__item")).toHaveLength(
          slidesEnabled && inputMode === "video" ? 15 : 0,
        );
      }
    }
  },
);

it("styles advanced settings before opening and measuring them", () => {
  const advancedSettingsEl = document.createElement("details");
  const advancedSettingsBodyEl = document.createElement("div");
  const seen: string[] = [];
  Object.defineProperty(advancedSettingsBodyEl, "scrollHeight", {
    get: () => seen.push(`${advancedSettingsEl.open}:${advancedSettingsBodyEl.style.height}`),
  });
  advancedSettingsBodyEl.animate = vi.fn(() => ({}) as Animation);
  const controls = createDrawerControls({ advancedSettingsEl, advancedSettingsBodyEl } as never);
  controls.toggleAdvancedSettings(true);
  expect(seen).toEqual(["true:0px"]);
});

it("reconciles slide order, removed slides, seek targets, and source changes", () => {
  const hostEl = document.createElement("div");
  const onSeek = vi.fn();
  const state = {
    slidesEnabled: true,
    inputMode: "video" as const,
    preferredLayout: "strip" as const,
    slides: {
      sourceId: "first",
      sourceKind: "direct",
      sourceUrl: "https://example.com",
      ocrAvailable: false,
      slides: [0, 1, 2].map((index) => ({ index, timestamp: index * 10 })),
    },
    descriptions: new Map([[0, "description"]]),
    titles: new Map(),
  };
  const renderer = createSlidesRenderer({
    hostEl,
    markdownHostEl: document.createElement("article"),
    ensureDescriptions: vi.fn(),
    getState: () => state,
    updateThumb: vi.fn(),
    updateMeta: vi.fn(),
    onSeek,
  });
  renderer.forceRender();
  const root = hostEl.querySelector(".slideGallery");
  const retained = hostEl.querySelector('[data-slide-index="2"]');
  state.slides.slides = [
    { index: 2, timestamp: 25 },
    { index: 0, timestamp: 0 },
  ];
  renderer.forceRender();
  expect(hostEl.querySelector(".slideGallery")).toBe(root);
  const items = Array.from(hostEl.querySelectorAll<HTMLButtonElement>(".slideGallery__item"));
  expect(items.map((item) => item.dataset.slideIndex)).toEqual(["2", "0"]);
  expect(items[0]).toBe(retained);
  items[0].click();
  expect(onSeek).toHaveBeenCalledExactlyOnceWith(25);

  state.slides.sourceId = "second";
  renderer.forceRender();
  expect(hostEl.querySelector(".slideGallery")).not.toBe(root);
  expect(hostEl.querySelector('[data-slide-index="2"]')).not.toBe(retained);
});
