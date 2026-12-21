import {
  setText as setUiText,
  message as uiMessage,
  setLocalizedAttribute as setUiAttribute,
} from "../../lib/i18n";
import type { SseSlidesData } from "../../lib/runtime-contracts";
import type { SlidesLayout } from "../../lib/settings";
import { resolveSlidesRenderLayout } from "./slides-view-policy";

type SlideItem = SseSlidesData["slides"][number];

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string) => {
  const element = document.createElement(tag);
  element.className = className;
  return element;
};

type SlidesRendererState = {
  slidesEnabled: boolean;
  inputMode: "page" | "video";
  preferredLayout: SlidesLayout;
  slides: SseSlidesData | null;
  descriptions: Map<number, string>;
  titles: Map<number, string>;
};

export function createSlidesRenderer({
  hostEl,
  markdownHostEl,
  getState,
  ensureDescriptions,
  onSeek,
  updateThumb,
  updateMeta,
}: {
  hostEl: HTMLElement;
  markdownHostEl: HTMLElement;
  getState: () => SlidesRendererState;
  ensureDescriptions: () => void;
  onSeek: (seconds: number | null | undefined) => void;
  updateThumb: (
    img: HTMLImageElement,
    thumb: HTMLElement,
    imageUrl: string | null | undefined,
  ) => void;
  updateMeta: (
    el: HTMLElement,
    index: number,
    timestamp: number | null | undefined,
    title?: string | null,
    total?: number | null,
  ) => void;
}) {
  let galleryRenderQueued = 0;

  const resolveLayout = () => resolveSlidesRenderLayout(getState());

  const bindSeek = (el: HTMLElement, timestamp: number | null | undefined) => {
    el.onclick = () => onSeek(timestamp);
  };

  const clear = () => {
    hostEl.querySelector(".slideGallery")?.remove();
  };

  const stripSlidePlaceholders = (container: HTMLElement) => {
    for (const placeholder of Array.from(container.querySelectorAll("span.slideInline"))) {
      placeholder.remove();
    }
  };

  const ensureGallery = (sourceId: string) => {
    let root = hostEl.querySelector<HTMLDivElement>(".slideGallery");
    if (!root || root.dataset.sourceId !== sourceId) {
      root?.remove();
      root = el("div", "slideGallery");
      root.dataset.sourceId = sourceId;
      root.appendChild(el("div", "slideGallery__list"));
      hostEl.prepend(root);
    }
    return root;
  };

  function createGalleryItem(slide: SlideItem) {
    const item = el("button", "slideGallery__item");
    item.type = "button";
    item.dataset.slideIndex = String(slide.index);
    const media = el("div", "slideGallery__media");
    const thumb = el("div", "slideInline__thumb");
    thumb.classList.add("slideGallery__thumb", "isPlaceholder");
    const img = el("img", "slideInline__thumbImage");
    setUiAttribute(img, "alt", uiMessage("slides.imageAlt", { index: slide.index }));
    thumb.appendChild(img);
    media.appendChild(thumb);
    const body = el("div", "slideGallery__body");
    const meta = el("div", "slideGallery__meta");
    meta.dataset.localeIgnore = "true";
    const text = el("div", "slideGallery__text");
    text.dataset.localeIgnore = "true";
    body.append(meta, text);
    item.append(media, body);
    return item;
  }

  const renderSlideGallery = () => {
    const state = getState();
    const data = state.slides;
    if (!state.slidesEnabled || state.inputMode !== "video" || !data?.slides.length) {
      clear();
      return;
    }
    const { slides } = data;
    if (!state.descriptions.size) ensureDescriptions();
    const root = ensureGallery(data.sourceId);
    const list = root.querySelector<HTMLDivElement>(".slideGallery__list");
    if (!list) return;

    const existing = new Map<number, HTMLButtonElement>();
    const wanted = new Set(slides.map((slide) => slide.index));
    for (const item of list.querySelectorAll<HTMLButtonElement>(".slideGallery__item")) {
      const index = Number(item.dataset.slideIndex);
      if (!Number.isFinite(index)) continue;
      if (wanted.has(index)) existing.set(index, item);
      else item.remove();
    }

    for (const slide of slides) {
      let item = existing.get(slide.index);
      if (!item) {
        item = createGalleryItem(slide);
        list.appendChild(item);
      }
      const thumb = item.querySelector<HTMLDivElement>(".slideGallery__thumb");
      const img = item.querySelector<HTMLImageElement>("img.slideInline__thumbImage");
      const meta = item.querySelector<HTMLDivElement>(".slideGallery__meta");
      const text = item.querySelector<HTMLDivElement>(".slideGallery__text");
      if (!thumb || !img || !meta || !text) continue;

      updateThumb(img, thumb, slide.imageUrl);
      updateMeta(
        meta,
        slide.index,
        slide.timestamp,
        state.titles.get(slide.index) ?? null,
        slides.length,
      );
      setUiText(text, state.descriptions.get(slide.index) ?? "");
      bindSeek(item, slide.timestamp);
      list.appendChild(item);
    }
  };

  const renderInline = (container: HTMLElement, opts?: { fallback?: boolean }) => {
    if (container === markdownHostEl) {
      stripSlidePlaceholders(container);
      if (opts?.fallback) queueRender();
      return;
    }
    const state = getState();
    if (!state.slides) return;
    const slidesByIndex = new Map(state.slides.slides.map((slide) => [slide.index, slide]));
    const slideTotal = state.slides.slides.length;
    let replacedCount = 0;
    for (const placeholder of Array.from(container.querySelectorAll("span.slideInline"))) {
      const index = Number(placeholder.getAttribute("data-slide-index"));
      const slide = slidesByIndex.get(index);
      if (!slide) continue;
      const wrapper = el("div", "slideInline");
      wrapper.dataset.slideIndex = String(index);
      const button = document.createElement("button");
      button.type = "button";
      const thumb = document.createElement("div");
      thumb.className = "slideInline__thumb isPlaceholder";
      const img = el("img", "slideInline__thumbImage");
      setUiAttribute(img, "alt", uiMessage("slides.imageAlt", { index }));
      updateThumb(img, thumb, slide.imageUrl);
      const caption = el("div", "slideCaption");
      caption.dataset.localeIgnore = "true";
      updateMeta(caption, index, slide.timestamp, state.titles.get(index) ?? null, slideTotal);
      thumb.appendChild(img);
      button.append(thumb, caption);
      bindSeek(button, slide.timestamp);
      wrapper.appendChild(button);
      placeholder.replaceWith(wrapper);
      replacedCount += 1;
    }
    if (opts?.fallback && replacedCount === 0) {
      queueRender();
    }
  };

  // The layout policy always selects the gallery for enabled video slides.
  const queueRender = () => {
    if (resolveLayout() !== "gallery" || galleryRenderQueued) return;
    galleryRenderQueued = window.setTimeout(() => {
      galleryRenderQueued = 0;
      renderSlideGallery();
    }, 120);
  };

  const applyLayout = () => {
    if (resolveLayout() === "gallery") queueRender();
    else clear();
  };

  const forceRender = () => {
    if (resolveLayout() === "gallery") renderSlideGallery();
    return hostEl.children.length;
  };

  return {
    applyLayout,
    clear,
    queueRender,
    renderInline,
    forceRender,
  };
}
