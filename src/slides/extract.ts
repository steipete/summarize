import { promises as fs } from "node:fs";
import type { MediaCache } from "../content/index.js";
import { type CliProgressCallback, emitCliMessage } from "../locale.js";
import { downloadRemoteVideo, downloadYoutubeVideo, resolveYoutubeStreamUrl } from "./download.js";
import {
  buildSlideTimeline,
  type SlidesChunkMeta,
  renameSlidesWithTimestamps,
  SLIDES_PROGRESS,
  writeSlidesJson,
} from "./extract-finalize.js";
import { detectSlideTimestamps, extractFramesAtTimestamps } from "./frame-extraction.js";
import { prepareSlidesInput } from "./ingest.js";
import { runOcrOnSlides } from "./ocr.js";
import {
  createSlidesLogger,
  createSlidesProgress,
  resolveRunnableTool,
  resolveSlidesSampleCount,
  resolveSlidesStreamFallback,
  resolveSlidesWorkers,
  resolveSlidesYtDlpExtractFormat,
} from "./runtime.js";
import {
  adjustTimestampWithinSegment,
  applyMinDurationFilter,
  buildSceneSegments,
  findSceneSegment,
  selectSlideTimestamps,
} from "./scene-detection.js";
import type { SlideSettings } from "./settings.js";
import {
  prepareSlidesDir,
  withSlidesLock,
  readSlidesCacheIfValid,
  resolveSlidesDir,
} from "./store.js";
import type { SlideExtractionResult, SlideImage, SlideSource } from "./types.js";

export { parseShowinfoTimestamp, resolveExtractedTimestamp } from "./scene-detection.js";

type ExtractSlidesArgs = {
  source: SlideSource;
  settings: SlideSettings;
  noCache?: boolean;
  mediaCache?: MediaCache | null;
  env: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  timeoutMs: number;
  ytDlpPath: string | null;
  disableYtDlpAutoResolve?: boolean;
  allowRemoteUrlFallback?: boolean;
  ytDlpCookiesFromBrowser?: string | null;
  ffmpegPath: string | null;
  tesseractPath: string | null;
  hooks?: {
    onSlideChunk?: (chunk: { slide: SlideImage; meta: SlidesChunkMeta }) => void;
    onSlidesTimeline?: ((slides: SlideExtractionResult) => void) | null;
    onSlidesProgress?: CliProgressCallback | null;
    onSlidesLog?: ((message: string) => void) | null;
  } | null;
};

async function releaseSlideInput(cleanup: (() => Promise<void>) | null | undefined): Promise<void> {
  if (!cleanup) return;
  try {
    await cleanup();
  } catch {
    // A temp-file delete must not replace a finished extract or hide the original error.
  }
}

export async function extractSlidesForSource({
  source,
  settings,
  noCache = false,
  mediaCache = null,
  env,
  fetchImpl,
  timeoutMs,
  ytDlpPath,
  disableYtDlpAutoResolve = false,
  allowRemoteUrlFallback = true,
  ytDlpCookiesFromBrowser,
  ffmpegPath,
  tesseractPath,
  hooks,
}: ExtractSlidesArgs): Promise<SlideExtractionResult> {
  const slidesDir = resolveSlidesDir(settings.outputDir, source.sourceId);
  return withSlidesLock(
    slidesDir,
    async () => {
      const { logSlides, logSlidesTiming } = createSlidesLogger(hooks?.onSlidesLog ?? null);
      if (!noCache) {
        const cached = await readSlidesCacheIfValid({ source, settings });
        if (cached) {
          hooks?.onSlidesTimeline?.(cached);
          return cached;
        }
      }

      const reportSlidesProgress = createSlidesProgress(hooks?.onSlidesProgress);

      const warnings: string[] = [];
      const totalStartedAt = Date.now();
      const ffmpegBinary =
        ffmpegPath ??
        (await resolveRunnableTool({
          binary: "ffmpeg",
          env,
          explicitEnvKey: "FFMPEG_PATH",
          probeArgs: ["-version"],
        }));
      if (!ffmpegBinary) {
        throw new Error("Missing ffmpeg (install ffmpeg or add it to PATH).");
      }
      const workers =
        typeof ffmpegBinary === "object" && ffmpegBinary.source === "wasm"
          ? 1
          : resolveSlidesWorkers(env);
      logSlides(
        `pipeline=ingest(sequential)->scene-detect(parallel:${workers})->extract-frames(parallel:${workers})->ocr(parallel:${workers})`,
      );
      const ffprobeBinary = await resolveRunnableTool({
        binary: "ffprobe",
        env,
        explicitEnvKey: "FFPROBE_PATH",
        probeArgs: ["-version"],
      });

      if (tesseractPath == null || (settings.ocr && !tesseractPath)) {
        tesseractPath = await resolveRunnableTool({
          binary: "tesseract",
          env,
          explicitEnvKey: "TESSERACT_PATH",
          probeArgs: ["--version"],
        });
      }
      if (settings.ocr && !tesseractPath) {
        throw new Error("Missing tesseract OCR (install tesseract or skip --slides-ocr).");
      }
      const ocrAvailable = Boolean(tesseractPath);

      {
        const prepareStartedAt = Date.now();
        await prepareSlidesDir(slidesDir);
        logSlidesTiming("prepare output dir", prepareStartedAt);
      }
      reportSlidesProgress?.("prepare", SLIDES_PROGRESS.PREPARE);

      const ytDlpBinary =
        ytDlpPath ??
        (disableYtDlpAutoResolve
          ? null
          : await resolveRunnableTool({
              binary: "yt-dlp",
              env,
              explicitEnvKey: "YT_DLP_PATH",
              probeArgs: ["--version"],
            }));

      const {
        inputPath,
        inputCleanup,
        warnings: ingestWarnings,
      } = await prepareSlidesInput({
        source,
        mediaCache,
        timeoutMs,
        fetchImpl,
        ytDlpPath: ytDlpBinary,
        allowRemoteUrlFallback,
        ytDlpCookiesFromBrowser,
        resolveSlidesYtDlpExtractFormat: () => resolveSlidesYtDlpExtractFormat(env),
        resolveSlidesStreamFallback: () => resolveSlidesStreamFallback(env),
        reportSlidesProgress,
        logSlidesTiming,
        downloadYoutubeVideo,
        downloadRemoteVideo,
        resolveYoutubeStreamUrl,
      });
      warnings.push(...ingestWarnings);

      try {
        const ffmpegStartedAt = Date.now();
        reportSlidesProgress?.("detect", SLIDES_PROGRESS.START_DETECTION);
        const detection = await detectSlideTimestamps({
          ffmpegPath: ffmpegBinary,
          ffprobePath: ffprobeBinary,
          inputPath,
          sceneThreshold: settings.sceneThreshold,
          autoTuneThreshold: settings.autoTuneThreshold,
          env,
          timeoutMs,
          warnings,
          workers,
          sampleCount: resolveSlidesSampleCount(env),
          onSegmentProgress: (completed, total) => {
            const ratio = total > 0 ? completed / total : 0;
            const mapped =
              SLIDES_PROGRESS.START_DETECTION +
              ratio * (SLIDES_PROGRESS.DETECT_SCENES - SLIDES_PROGRESS.START_DETECTION);
            reportSlidesProgress?.(
              "detect",
              mapped,
              total > 0 ? `(${completed}/${total})` : undefined,
            );
          },
          logSlides,
          logSlidesTiming,
        });
        reportSlidesProgress?.("detect", SLIDES_PROGRESS.DETECT_SCENES);
        logSlidesTiming("ffmpeg scene-detect", ffmpegStartedAt);

        const timestamps = selectSlideTimestamps(
          detection.timestamps,
          detection.durationSeconds,
          settings,
          warnings,
        );
        const sceneSegments = buildSceneSegments(detection.timestamps, detection.durationSeconds);
        const trimmed = timestamps.map((timestamp, index) => {
          const segment = findSceneSegment(sceneSegments, timestamp);
          return {
            index: index + 1,
            timestamp: adjustTimestampWithinSegment(timestamp, segment),
            imagePath: "",
            segment,
          };
        });

        const chunkMeta = {
          slidesDir,
          sourceUrl: source.url,
          sourceId: source.sourceId,
          sourceKind: source.kind,
          ocrAvailable,
        };
        const timeline = {
          ...chunkMeta,
          sceneThreshold: settings.sceneThreshold,
          autoTuneThreshold: settings.autoTuneThreshold,
          autoTune: detection.autoTune,
          maxSlides: settings.maxSlides,
          minSlideDuration: settings.minDurationSeconds,
          ocrRequested: settings.ocr,
        };
        hooks?.onSlidesTimeline?.(buildSlideTimeline(timeline, trimmed, warnings));
        const onSlideChunk = hooks?.onSlideChunk;
        if (onSlideChunk) {
          for (const { segment: _segment, ...slide } of trimmed)
            onSlideChunk({ slide, meta: chunkMeta });
        }

        const stageProgress =
          (phase: "frames" | "ocr", start: number, end: number) =>
          (completed: number, total: number) => {
            const ratio = total > 0 ? completed / total : 0;
            reportSlidesProgress?.(
              phase,
              start + ratio * (end - start),
              total > 0 ? `(${completed}/${total})` : "",
            );
          };
        const reportFrameProgress = stageProgress(
          "frames",
          SLIDES_PROGRESS.DETECT_SCENES,
          SLIDES_PROGRESS.EXTRACT_FRAMES,
        );
        reportFrameProgress(0, trimmed.length);

        const extractFramesStartedAt = Date.now();
        const extractedSlides = await extractFramesAtTimestamps({
          ffmpegPath: ffmpegBinary,
          inputPath,
          outputDir: slidesDir,
          timestamps: trimmed.map((slide) => slide.timestamp),
          segments: trimmed.map((slide) => slide.segment),
          durationSeconds: detection.durationSeconds,
          timeoutMs,
          workers,
          onProgress: reportFrameProgress,
          onThumbnailProgress: (percent) => reportSlidesProgress?.("thumbnails", percent),
          onSlide: onSlideChunk
            ? (slide) =>
                onSlideChunk({
                  slide,
                  meta: chunkMeta,
                })
            : null,
          logSlides,
          logSlidesTiming,
        });
        const extractElapsedMs = logSlidesTiming(
          `extract frames (count=${trimmed.length}, parallel=${workers})`,
          extractFramesStartedAt,
        );
        if (trimmed.length > 0) {
          logSlides(
            `extract frames avgMsPerFrame=${Math.round(extractElapsedMs / trimmed.length)}`,
          );
        }

        const rawSlides = applyMinDurationFilter(
          extractedSlides,
          settings.minDurationSeconds,
          warnings,
          (imagePath) => {
            void fs.rm(imagePath, { force: true }).catch(() => {});
          },
        );

        const renameStartedAt = Date.now();
        const renamedSlides = await renameSlidesWithTimestamps(rawSlides, slidesDir);
        logSlidesTiming("rename slides", renameStartedAt);
        if (renamedSlides.length === 0) {
          throw new Error("No slides extracted; try lowering --slides-scene-threshold.");
        }

        let slidesWithOcr = renamedSlides;
        if (settings.ocr && tesseractPath) {
          const ocrStartedAt = Date.now();
          logSlides(`ocr start count=${renamedSlides.length} mode=parallel workers=${workers}`);
          const reportOcrProgress = stageProgress(
            "ocr",
            SLIDES_PROGRESS.THUMBNAILS,
            SLIDES_PROGRESS.OCR,
          );
          reportOcrProgress(0, renamedSlides.length);
          slidesWithOcr = await runOcrOnSlides(
            renamedSlides,
            tesseractPath,
            workers,
            reportOcrProgress,
          );
          const elapsedMs = logSlidesTiming("ocr done", ocrStartedAt);
          logSlides(`ocr avgMsPerSlide=${Math.round(elapsedMs / renamedSlides.length)}`);
        }

        reportSlidesProgress?.("finalize", SLIDES_PROGRESS.FINAL - 1);
        if (onSlideChunk) {
          for (const slide of slidesWithOcr) onSlideChunk({ slide, meta: chunkMeta });
        }
        const result = buildSlideTimeline(timeline, slidesWithOcr, warnings);
        await writeSlidesJson(result);
        reportSlidesProgress?.("finalize", SLIDES_PROGRESS.FINAL);
        logSlidesTiming("slides total", totalStartedAt);
        return result;
      } finally {
        await releaseSlideInput(inputCleanup);
      }
    },
    () => {
      emitCliMessage(hooks?.onSlidesProgress, "en", "progress.slidesQueued");
    },
  );
}
