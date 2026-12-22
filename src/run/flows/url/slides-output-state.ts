import type { SlideTimelineEntry } from "@steipete/summarize-core/slides";
import type { SlideImage, SlideExtractionResult } from "../../../slides/index.js";

export type SlideState = SlideTimelineEntry & { imagePath: string | null };

export function createSlideOutputState(initialSlides: SlideExtractionResult | null | undefined) {
  const slidesByIndex = new Map<number, SlideState>();
  const pending = new Map<number, Array<(value: SlideState | null) => void>>();
  let order: number[] = [];
  let sourceUrl = initialSlides?.sourceUrl ?? "";
  let done = false;

  const updateSlideEntry = (slide: SlideImage) => {
    const existing = slidesByIndex.get(slide.index);
    const next: SlideState = {
      index: slide.index,
      timestamp:
        Number.isFinite(slide.timestamp) && slide.timestamp >= 0
          ? slide.timestamp
          : (existing?.timestamp ?? 0),
      imagePath: slide.imagePath ? slide.imagePath : (existing?.imagePath ?? null),
    };
    slidesByIndex.set(slide.index, next);
    if (slide.imagePath) {
      const waiters = pending.get(slide.index);
      if (waiters && waiters.length > 0) {
        pending.delete(slide.index);
        for (const resolve of waiters) {
          resolve(next);
        }
      }
    }
  };

  const setSourceUrl = (url?: string | null) => {
    if (url) sourceUrl = url;
  };

  const updateFromSlides = (slides: SlideExtractionResult) => {
    sourceUrl = slides.sourceUrl;
    const ordered = slides.slides
      .filter((slide) => Number.isFinite(slide.timestamp))
      .sort((a, b) => a.timestamp - b.timestamp);
    order = ordered.map((slide) => slide.index);
    for (const slide of slides.slides) {
      updateSlideEntry(slide);
    }
  };

  if (initialSlides) updateFromSlides(initialSlides);

  const markDone = () => {
    if (done) return;
    done = true;
    for (const [index, waiters] of pending.entries()) {
      const entry = slidesByIndex.get(index) ?? null;
      for (const resolve of waiters) {
        resolve(entry);
      }
    }
    pending.clear();
  };

  const waitForSlide = (index: number): Promise<SlideState | null> => {
    const existing = slidesByIndex.get(index);
    if (existing?.imagePath) return Promise.resolve(existing);
    if (done) return Promise.resolve(existing ?? null);
    return new Promise((resolve) => {
      const list = pending.get(index) ?? [];
      list.push(resolve);
      pending.set(index, list);
    });
  };

  return {
    setSourceUrl,
    updateFromSlides,
    updateSlideEntry,
    waitForSlide,
    markDone,
    getSlide: (index: number) => slidesByIndex.get(index) ?? null,
    getOrder: () => order.slice(),
    getSourceUrl: () => sourceUrl,
  };
}
