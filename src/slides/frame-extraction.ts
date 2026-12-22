import { promises as fs } from "node:fs";
import path from "node:path";
import { resolveExecutableInPath } from "../application/environment.js";
import { SLIDES_PROGRESS } from "./extract-finalize.js";
import { runProcess, runWithConcurrency, type ProcessCommand } from "./process.js";
import { calibrateSceneThreshold } from "./scene-calibration.js";
import {
  buildSegments,
  clamp,
  detectSceneTimestamps,
  parseShowinfoTimestamp,
  probeVideoDuration,
  type SceneSegment,
  resolveExtractedTimestamp,
  resolveFfmpegVfrArgs,
  roundThreshold,
} from "./scene-detection.js";
import type { SlideAutoTune, SlideImage } from "./types.js";

export async function detectSlideTimestamps({
  ffmpegPath,
  ffprobePath,
  inputPath,
  sceneThreshold,
  autoTuneThreshold,
  env,
  timeoutMs,
  warnings,
  workers,
  sampleCount,
  onSegmentProgress,
  logSlides,
  logSlidesTiming,
}: {
  ffmpegPath: ProcessCommand;
  ffprobePath: ProcessCommand | null;
  inputPath: string;
  sceneThreshold: number;
  autoTuneThreshold: boolean;
  env: Record<string, string | undefined>;
  timeoutMs: number;
  warnings: string[];
  workers: number;
  sampleCount: number;
  onSegmentProgress?: ((completed: number, total: number) => void) | null;
  logSlides?: ((message: string) => void) | null;
  logSlidesTiming?: ((label: string, startedAt: number) => number) | null;
}): Promise<{ timestamps: number[]; autoTune: SlideAutoTune; durationSeconds: number | null }> {
  const probeStartedAt = Date.now();
  const resolvedFfprobePath = ffprobePath ?? resolveExecutableInPath("ffprobe", env);
  const durationSeconds = resolvedFfprobePath
    ? await probeVideoDuration({
        ffprobePath: resolvedFfprobePath,
        inputPath,
        timeoutMs,
      })
    : null;
  logSlidesTiming?.("ffprobe video info", probeStartedAt);

  const calibration = await calibrateSceneThreshold({
    ffmpegPath,
    inputPath,
    durationSeconds,
    sampleCount,
    timeoutMs,
    logSlides,
  });

  const chosenThreshold = autoTuneThreshold ? calibration.threshold : sceneThreshold;
  if (autoTuneThreshold && chosenThreshold !== sceneThreshold) {
    warnings.push(`Auto-tuned scene threshold from ${sceneThreshold} to ${chosenThreshold}`);
  }

  const segments = buildSegments(durationSeconds, workers);
  const vfrArgs = await resolveFfmpegVfrArgs({ ffmpegPath, timeoutMs });
  logSlides?.(`scene detection output sync=${vfrArgs[0]}`);
  const detect = async (threshold: number, phase: "base" | "retry") => {
    const startedAt = Date.now();
    const timestamps = await detectSceneTimestamps({
      ffmpegPath,
      inputPath,
      threshold,
      timeoutMs,
      vfrArgs,
      segments,
      workers,
      onSegmentProgress,
    });
    logSlidesTiming?.(
      `scene detection ${phase} (threshold=${threshold}, segments=${segments.length})`,
      startedAt,
    );
    return timestamps;
  };
  let effectiveThreshold = chosenThreshold;
  let timestamps = await detect(chosenThreshold, "base");
  if (timestamps.length === 0) {
    const fallbackThreshold = Math.max(0.05, roundThreshold(chosenThreshold * 0.5));
    if (fallbackThreshold !== chosenThreshold) {
      timestamps = await detect(fallbackThreshold, "retry");
      warnings.push(
        `Scene detection retry used lower threshold ${fallbackThreshold} after zero detections`,
      );
      if (timestamps.length > 0) effectiveThreshold = fallbackThreshold;
    }
  }
  const autoTune: SlideAutoTune = autoTuneThreshold
    ? {
        enabled: true,
        chosenThreshold: effectiveThreshold,
        confidence: calibration.confidence,
        strategy: "hash",
      }
    : {
        enabled: false,
        chosenThreshold: sceneThreshold,
        confidence: 0,
        strategy: "none",
      };

  return { timestamps, autoTune, durationSeconds };
}

export async function extractFramesAtTimestamps({
  ffmpegPath,
  inputPath,
  outputDir,
  timestamps,
  segments,
  durationSeconds,
  timeoutMs,
  workers,
  onProgress,
  onThumbnailProgress,
  onSlide,
  logSlides,
  logSlidesTiming,
}: {
  ffmpegPath: ProcessCommand;
  inputPath: string;
  outputDir: string;
  timestamps: number[];
  segments?: Array<SceneSegment | null>;
  durationSeconds?: number | null;
  timeoutMs: number;
  workers: number;
  onProgress?: ((completed: number, total: number) => void) | null;
  onThumbnailProgress?: ((percent: number) => void) | null;
  onSlide?: ((slide: SlideImage) => void) | null;
  logSlides?: ((message: string) => void) | null;
  logSlidesTiming?: ((label: string, startedAt: number) => number) | null;
}): Promise<SlideImage[]> {
  type FrameStats = { ymin: number | null; ymax: number | null; yavg: number | null };
  type FrameQuality = { brightness: number; contrast: number };

  const FRAME_ADJUST_RANGE_SECONDS = 10;
  const FRAME_ADJUST_STEP_SECONDS = 2;
  const FRAME_MIN_BRIGHTNESS = 0.24;
  const FRAME_MIN_CONTRAST = 0.16;
  const SEEK_PAD_SECONDS = 8;

  const clampTimestamp = (value: number) => {
    const upper =
      typeof durationSeconds === "number" && Number.isFinite(durationSeconds) && durationSeconds > 0
        ? Math.max(0, durationSeconds - 0.1)
        : Number.POSITIVE_INFINITY;
    return clamp(value, 0, upper);
  };

  const resolveSegmentBounds = (segment: SceneSegment | null) => {
    if (!segment) return null;
    const start = Math.max(0, segment.start);
    const end =
      typeof segment.end === "number" && Number.isFinite(segment.end) ? segment.end : null;
    if (end != null && end <= start) return null;
    return { start, end };
  };

  const resolveSegmentPadding = (segment: SceneSegment | null) => {
    if (!segment || segment.end == null) return 0;
    const duration = Math.max(0, segment.end - segment.start);
    if (duration <= 0) return 0;
    return Math.min(1.5, Math.max(0.2, duration * 0.08));
  };

  const parseSignalstats = (line: string, stats: FrameStats): void => {
    if (!line.includes("lavfi.signalstats.")) return;
    const match = line.match(/lavfi\.signalstats\.(YMIN|YMAX|YAVG)=(\d+(?:\.\d+)?)/);
    if (!match) return;
    const value = Number(match[2]);
    if (!Number.isFinite(value)) return;
    if (match[1] === "YMIN") stats.ymin = value;
    if (match[1] === "YMAX") stats.ymax = value;
    if (match[1] === "YAVG") stats.yavg = value;
  };

  const toQuality = (stats: FrameStats): FrameQuality | null => {
    if (stats.ymin == null || stats.ymax == null || stats.yavg == null) return null;
    const brightness = clamp(stats.yavg / 255, 0, 1);
    const contrast = clamp((stats.ymax - stats.ymin) / 255, 0, 1);
    return { brightness, contrast };
  };

  const scoreQuality = (quality: FrameQuality, deltaSeconds: number) => {
    const penalty = Math.min(1, Math.abs(deltaSeconds) / FRAME_ADJUST_RANGE_SECONDS) * 0.05;
    return quality.brightness * 0.55 + quality.contrast * 0.45 - penalty;
  };

  const extractFrame = async (
    timestamp: number,
    outputPath: string,
    effectiveTimeoutMs = timeoutMs,
  ): Promise<{
    quality: FrameQuality | null;
    actualTimestamp: number | null;
    seekBase: number;
  }> => {
    const stats: FrameStats = { ymin: null, ymax: null, yavg: null };
    let actualTimestamp: number | null = null;
    const seekBase = Math.max(0, timestamp - SEEK_PAD_SECONDS);
    const seekOffset = Math.max(0, timestamp - seekBase);
    const args = [
      "-hide_banner",
      ...(seekBase > 0 ? ["-ss", String(seekBase)] : []),
      "-i",
      inputPath,
      "-vf",
      `trim=start=${seekOffset},signalstats,showinfo,metadata=print`,
      "-vframes",
      "1",
      "-q:v",
      "2",
      "-an",
      "-sn",
      "-update",
      "1",
      outputPath,
    ];
    await runProcess({
      command: ffmpegPath,
      args,
      timeoutMs: effectiveTimeoutMs,
      errorLabel: "ffmpeg",
      onStderrLine: (line) => {
        if (actualTimestamp == null) {
          const parsed = parseShowinfoTimestamp(line);
          if (parsed != null) actualTimestamp = parsed;
        }
        parseSignalstats(line, stats);
      },
    });
    const stat = await fs.stat(outputPath).catch(() => null);
    if (!stat?.isFile() || stat.size === 0) {
      throw new Error(`ffmpeg produced no output frame at ${outputPath}`);
    }
    const quality = toQuality(stats);
    return {
      quality,
      actualTimestamp,
      seekBase,
    };
  };

  const slides: SlideImage[] = [];
  const startedAt = Date.now();
  const tasks = timestamps.map((timestamp, index) => async () => {
    const segment = segments?.[index] ?? null;
    const bounds = resolveSegmentBounds(segment);
    const padding = resolveSegmentPadding(segment);
    const clampedTimestamp = clampTimestamp(timestamp);
    const safeTimestamp =
      bounds && bounds.end != null
        ? bounds.end - padding <= bounds.start + padding
          ? clampTimestamp(bounds.start + (bounds.end - bounds.start) * 0.5)
          : clamp(clampedTimestamp, bounds.start + padding, bounds.end - padding)
        : bounds
          ? Math.max(bounds.start + padding, clampedTimestamp)
          : clampedTimestamp;
    const outputPath = path.join(outputDir, `slide_${String(index + 1).padStart(4, "0")}.png`);
    const extracted = await extractFrame(safeTimestamp, outputPath);
    const resolvedTimestamp = resolveExtractedTimestamp({
      requested: safeTimestamp,
      actual: extracted.actualTimestamp,
      seekBase: extracted.seekBase,
    });
    const delta = resolvedTimestamp - safeTimestamp;
    if (Math.abs(delta) >= 0.25) {
      const actualLabel =
        extracted.actualTimestamp != null && Number.isFinite(extracted.actualTimestamp)
          ? extracted.actualTimestamp.toFixed(2)
          : "n/a";
      logSlides?.(
        `frame pts slide=${index + 1} req=${safeTimestamp.toFixed(2)}s actual=${actualLabel}s base=${extracted.seekBase.toFixed(2)}s -> ${resolvedTimestamp.toFixed(2)}s delta=${delta.toFixed(2)}s`,
      );
    }
    const imageVersion = Date.now();
    onSlide?.({
      index: index + 1,
      timestamp: resolvedTimestamp,
      imagePath: outputPath,
      imageVersion,
    });
    return {
      index: index + 1,
      timestamp: resolvedTimestamp,
      imagePath: outputPath,
      quality: extracted.quality,
      imageVersion,
      segment: bounds,
    };
  });
  const ordered = await runWithConcurrency(tasks, workers, onProgress);
  const fixTasks: Array<() => Promise<void>> = [];
  for (const frame of ordered) {
    slides.push({
      index: frame.index,
      timestamp: frame.timestamp,
      imagePath: frame.imagePath,
      imageVersion: frame.imageVersion,
    });
    const quality = frame.quality;
    if (!quality) continue;
    const shouldPreferBrighterFirstSlide = frame.index === 1 && frame.timestamp < 8;
    const needsAdjust =
      quality.brightness < FRAME_MIN_BRIGHTNESS ||
      quality.contrast < FRAME_MIN_CONTRAST ||
      (shouldPreferBrighterFirstSlide && (quality.brightness < 0.58 || quality.contrast < 0.2));
    if (!needsAdjust) continue;
    fixTasks.push(async () => {
      const bounds = frame.segment;
      const padding = resolveSegmentPadding(bounds);
      const minTs = bounds
        ? clampTimestamp(bounds.start + padding)
        : clampTimestamp(frame.timestamp - FRAME_ADJUST_RANGE_SECONDS);
      const maxTs =
        bounds && bounds.end != null
          ? clampTimestamp(bounds.end - padding)
          : clampTimestamp(frame.timestamp + FRAME_ADJUST_RANGE_SECONDS);
      if (maxTs <= minTs) return;
      const baseTimestamp = clamp(frame.timestamp, minTs, maxTs);
      const maxRange = Math.min(FRAME_ADJUST_RANGE_SECONDS, maxTs - minTs);
      if (!Number.isFinite(maxRange) || maxRange < FRAME_ADJUST_STEP_SECONDS) return;
      const candidateOffsets: number[] = [];
      for (
        let offset = FRAME_ADJUST_STEP_SECONDS;
        offset <= maxRange;
        offset += FRAME_ADJUST_STEP_SECONDS
      ) {
        candidateOffsets.push(offset, -offset);
      }
      let best = { quality, score: scoreQuality(quality, 0) };
      let selectedTimestamp: number | null = null;
      const minImproveDelta = shouldPreferBrighterFirstSlide ? 0.015 : 0.03;
      for (const offsetSeconds of candidateOffsets) {
        const candidateTimestamp = clamp(baseTimestamp + offsetSeconds, minTs, maxTs);
        if (Math.abs(candidateTimestamp - baseTimestamp) < 0.01) continue;
        const tempPath = path.join(
          outputDir,
          `slide_${String(frame.index).padStart(4, "0")}_alt.png`,
        );
        try {
          const candidate = await extractFrame(
            candidateTimestamp,
            tempPath,
            timeoutMs > 12_000 ? 12_000 : timeoutMs,
          );
          if (!candidate.quality) continue;
          const resolvedCandidateTimestamp = resolveExtractedTimestamp({
            requested: candidateTimestamp,
            actual: candidate.actualTimestamp,
            seekBase: candidate.seekBase,
          });
          const score = scoreQuality(candidate.quality, offsetSeconds);
          if (score > best.score + minImproveDelta) {
            best = { quality: candidate.quality, score };
            try {
              await fs.rename(tempPath, frame.imagePath);
            } catch (err) {
              const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
              if (code === "EEXIST") {
                await fs.rm(frame.imagePath, { force: true }).catch(() => null);
                await fs.rename(tempPath, frame.imagePath);
              } else {
                throw err;
              }
            }
            selectedTimestamp = resolvedCandidateTimestamp;
          } else {
            await fs.rm(tempPath, { force: true }).catch(() => null);
          }
        } catch {
          await fs.rm(tempPath, { force: true }).catch(() => null);
        }
      }
      if (selectedTimestamp === null) return;
      const updatedVersion = Date.now();
      const slide = slides[frame.index - 1];
      if (slide) {
        slide.imageVersion = updatedVersion;
        slide.timestamp = selectedTimestamp;
      }
      if (selectedTimestamp !== frame.timestamp) {
        const offsetSeconds = (selectedTimestamp - frame.timestamp).toFixed(2);
        const baseBrightness = quality.brightness.toFixed(2);
        const baseContrast = quality.contrast.toFixed(2);
        const bestBrightness = best.quality.brightness.toFixed(2);
        const bestContrast = best.quality.contrast.toFixed(2);
        logSlides?.(
          `thumbnail adjust slide=${frame.index} ts=${frame.timestamp.toFixed(2)}s -> ${selectedTimestamp.toFixed(2)}s offset=${offsetSeconds}s base=${baseBrightness}/${baseContrast} best=${bestBrightness}/${bestContrast}`,
        );
      }
      onSlide?.({
        index: frame.index,
        timestamp: selectedTimestamp,
        imagePath: frame.imagePath,
        imageVersion: updatedVersion,
      });
    });
  }
  if (fixTasks.length > 0) {
    const fixStartedAt = Date.now();
    const { EXTRACT_FRAMES: THUMB_START, THUMBNAILS: THUMB_END } = SLIDES_PROGRESS;
    onThumbnailProgress?.(THUMB_START);
    logSlides?.(
      `thumbnail adjust start count=${fixTasks.length} range=±${FRAME_ADJUST_RANGE_SECONDS}s step=${FRAME_ADJUST_STEP_SECONDS}s`,
    );
    await runWithConcurrency(fixTasks, Math.min(4, workers), (completed, total) => {
      const ratio = total > 0 ? completed / total : 0;
      const percent = Math.round(THUMB_START + ratio * (THUMB_END - THUMB_START));
      onThumbnailProgress?.(percent);
    });
    onThumbnailProgress?.(THUMB_END);
    logSlidesTiming?.("thumbnail adjust done", fixStartedAt);
  }
  logSlidesTiming?.(
    `extract frame loop (count=${timestamps.length}, workers=${workers})`,
    startedAt,
  );
  return slides;
}
