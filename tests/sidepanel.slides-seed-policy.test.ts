import { describe, expect, it } from "vitest";
import { shouldSeedPlannedSlidesForRun } from "../apps/chrome-extension/src/entrypoints/sidepanel/slides-seed-policy.js";

describe("sidepanel slides seed policy", () => {
  it("seeds planned slides for explicit video mode", () => {
    expect(
      shouldSeedPlannedSlidesForRun({
        inputMode: "video",
        media: null,
        mediaAvailable: false,
        runUrl: "https://example.com/video",
        slidesEnabled: true,
      }),
    ).toBe(true);
  });

  it("seeds planned slides when media arrives before mode flips", () => {
    expect(
      shouldSeedPlannedSlidesForRun({
        inputMode: "page",
        media: { hasVideo: true, hasAudio: true, hasCaptions: false },
        mediaAvailable: false,
        runUrl: "https://example.com/video",
        slidesEnabled: true,
      }),
    ).toBe(true);
  });

  it("seeds planned slides for youtube urls even before media state lands", () => {
    expect(
      shouldSeedPlannedSlidesForRun({
        inputMode: "page",
        media: null,
        mediaAvailable: false,
        runUrl: "https://www.youtube.com/watch?v=abc123",
        slidesEnabled: true,
      }),
    ).toBe(true);
  });

  it("seeds when only media availability is known", () => {
    expect(
      shouldSeedPlannedSlidesForRun({
        inputMode: "page",
        media: null,
        mediaAvailable: true,
        runUrl: "https://example.com/article",
        slidesEnabled: true,
      }),
    ).toBe(true);
  });

  it("does not seed planned slides when slides are disabled", () => {
    expect(
      shouldSeedPlannedSlidesForRun({
        inputMode: "video",
        media: { hasVideo: true, hasAudio: true, hasCaptions: false },
        mediaAvailable: true,
        runUrl: "https://www.youtube.com/watch?v=abc123",
        slidesEnabled: false,
      }),
    ).toBe(false);
  });
});
