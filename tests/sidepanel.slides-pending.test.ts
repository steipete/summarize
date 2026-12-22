import { describe, expect, it } from "vitest";
import { hasResolvedSlidesPayload } from "../apps/chrome-extension/src/entrypoints/sidepanel/slides-pending.js";

describe("sidepanel pending slides", () => {
  it.each([
    { images: [], resolved: false },
    { images: [" ", null], resolved: false },
    { images: [null, "http://127.0.0.1:8787/v1/slides/youtube-abc123/1?v=1"], resolved: true },
  ])("detects resolved images in $images", ({ images, resolved }) => {
    expect(hasResolvedSlidesPayload({ slides: images.map((imageUrl) => ({ imageUrl })) })).toBe(
      resolved,
    );
  });
});
