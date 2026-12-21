import { promises as fs } from "node:fs";
import path from "node:path";
import { buildSlidesDirId, serializeSlideImagePath } from "./store.js";
import { SLIDE_EXTRACTION_VERSION, type SlideExtractionResult, type SlideImage } from "./types.js";

export const SLIDES_PROGRESS = {
  PREPARE: 2,
  START_DETECTION: 8,
  DETECT_SCENES: 60,
  EXTRACT_FRAMES: 90,
  THUMBNAILS: 96,
  OCR: 99,
  FINAL: 100,
} as const;

export type SlidesChunkMeta = Pick<
  SlideExtractionResult,
  "slidesDir" | "sourceUrl" | "sourceId" | "sourceKind" | "ocrAvailable"
>;

export function buildSlideTimeline(
  metadata: Omit<SlideExtractionResult, "slides" | "warnings" | "extractorVersion" | "slidesDirId">,
  slides: Array<SlideImage & { segment?: unknown }>,
  warnings: string[],
): SlideExtractionResult {
  const { sourceUrl, sourceKind, sourceId, slidesDir, ocrAvailable, ...settings } = metadata;
  return {
    extractorVersion: SLIDE_EXTRACTION_VERSION,
    sourceUrl,
    sourceKind,
    sourceId,
    slidesDir,
    slidesDirId: buildSlidesDirId(slidesDir),
    ...settings,
    ocrAvailable,
    slides: slides.map(({ segment: _segment, ...slide }) => slide),
    warnings,
  };
}

export async function renameSlidesWithTimestamps(
  slides: SlideImage[],
  slidesDir: string,
): Promise<SlideImage[]> {
  const renamed: SlideImage[] = [];
  for (const slide of slides) {
    const timestampLabel = slide.timestamp.toFixed(2);
    const filename = `slide_${slide.index.toString().padStart(4, "0")}_${timestampLabel}s.png`;
    const nextPath = path.join(slidesDir, filename);
    if (slide.imagePath !== nextPath) {
      await fs.rename(slide.imagePath, nextPath).catch(async () => {
        await fs.copyFile(slide.imagePath, nextPath);
        await fs.rm(slide.imagePath, { force: true });
      });
    }
    renamed.push({ ...slide, imagePath: nextPath });
  }
  return renamed;
}

export async function writeSlidesJson(result: SlideExtractionResult): Promise<void> {
  const { slides, warnings, ...metadata } = result;
  const { slidesDir } = metadata;
  const payload = {
    ...metadata,
    slideCount: slides.length,
    warnings,
    slides: slides.map((slide) => ({
      ...slide,
      imagePath: serializeSlideImagePath(slidesDir, slide.imagePath),
    })),
  };
  await fs.writeFile(path.join(slidesDir, "slides.json"), JSON.stringify(payload, null, 2), "utf8");
}
