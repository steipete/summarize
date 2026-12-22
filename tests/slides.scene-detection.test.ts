import { beforeEach, describe, expect, it, vi } from "vitest";
import { calibrateSceneThreshold } from "../src/slides/scene-calibration.js";

const mocks = vi.hoisted(() => ({
  runProcess: vi.fn(),
  runProcessCapture: vi.fn(),
  runProcessCaptureBuffer: vi.fn(),
}));

vi.mock("../src/slides/process.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/slides/process.js")>()),
  runProcess: mocks.runProcess,
  runProcessCapture: mocks.runProcessCapture,
  runProcessCaptureBuffer: mocks.runProcessCaptureBuffer,
}));

import { detectSlideTimestamps } from "../src/slides/frame-extraction.js";
import {
  adjustTimestampWithinSegment,
  applyMinDurationFilter,
  buildIntervalTimestamps,
  buildSceneSegments,
  buildSegments,
  clamp,
  detectSceneTimestamps,
  filterTimestampsByMinDuration,
  findSceneSegment,
  selectSlideTimestamps,
  parseShowinfoTimestamp,
  probeVideoDuration,
  resolveFfmpegVfrArgs,
  selectTimestampTargets,
} from "../src/slides/scene-detection.js";

describe("slides scene detection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("covers parsing, clamping, segments, and timestamp filters", () => {
    expect(clamp(-1, 0, 5)).toBe(0);
    expect(clamp(9, 0, 5)).toBe(5);
    expect(parseShowinfoTimestamp("foo")).toBeNull();
    expect(parseShowinfoTimestamp("showinfo pts_time:12.34")).toBe(12.34);

    expect(buildSegments(null, 4)).toEqual([{ start: 0, duration: 0 }]);
    expect(buildSegments(240, 3)).toEqual([
      { start: 0, duration: 80 },
      { start: 80, duration: 80 },
      { start: 160, duration: 80 },
    ]);

    expect(filterTimestampsByMinDuration([5, 1, 1.4, 4], 1.5)).toEqual([1, 4]);

    const removed: string[] = [];
    const warnings: string[] = [];
    expect(
      applyMinDurationFilter(
        [
          { index: 1, timestamp: 0, imagePath: "a.png" },
          { index: 2, timestamp: 1, imagePath: "b.png" },
          { index: 3, timestamp: 4, imagePath: "c.png" },
        ],
        2,
        warnings,
        (file) => removed.push(file),
      ),
    ).toEqual([
      { index: 1, timestamp: 0, imagePath: "a.png" },
      { index: 2, timestamp: 4, imagePath: "c.png" },
    ]);
    expect(removed).toEqual(["b.png"]);
    expect(warnings).toEqual(["Filtered 1 slides by min duration"]);
  });

  it("builds scene segments, finds active segments, and adjusts timestamps safely", () => {
    const segments = buildSceneSegments([4, 4.02, 10], 15);
    expect(segments).toEqual([
      { start: 0, end: 4 },
      { start: 4, end: 10 },
      { start: 10, end: 15 },
    ]);

    expect(findSceneSegment(segments, 9.9)).toEqual({ start: 4, end: 10 });
    expect(findSceneSegment([], 2)).toBeNull();
    expect(adjustTimestampWithinSegment(0.1, { start: 0, end: 4 })).toBeCloseTo(0.32, 2);
    expect(adjustTimestampWithinSegment(30, { start: 10, end: 11 })).toBeCloseTo(10.8, 2);
    expect(adjustTimestampWithinSegment(30, { start: 10, end: null })).toBe(30);
  });

  it("selects scene targets near interval targets and builds interval fallbacks", () => {
    expect(
      selectTimestampTargets({
        targets: [5, 20, 40],
        sceneTimestamps: [4.5, 18.5, 39, 39.2],
        minDurationSeconds: 5,
        intervalSeconds: 15,
      }),
    ).toEqual([4.5, 18.5, 39]);

    expect(
      selectTimestampTargets({
        targets: [5, 8],
        sceneTimestamps: [],
        minDurationSeconds: 10,
        intervalSeconds: 6,
      }),
    ).toEqual([5, 8]);

    expect(
      buildIntervalTimestamps({
        durationSeconds: 600,
        minDurationSeconds: 12,
        maxSlides: 3,
      }),
    ).toEqual({
      intervalSeconds: 200,
      timestamps: [0, 200, 400],
    });
    expect(
      buildIntervalTimestamps({
        durationSeconds: null,
        minDurationSeconds: 12,
        maxSlides: 3,
      }),
    ).toBeNull();
  });

  it("detects scene timestamps across segments and reports progress", async () => {
    mocks.runProcess.mockImplementation(async ({ args, onStderrLine }) => {
      const startIndex = args.indexOf("-ss");
      const offset = startIndex >= 0 ? Number(args[startIndex + 1]) : 0;
      onStderrLine?.(`showinfo pts_time:${1 + offset}`);
    });
    const progress: Array<[number, number]> = [];

    const timestamps = await detectSceneTimestamps({
      ffmpegPath: "ffmpeg",
      inputPath: "/tmp/video.mp4",
      threshold: 0.25,
      timeoutMs: 1000,
      vfrArgs: ["-vsync", "vfr"],
      segments: [
        { start: 0, duration: 10 },
        { start: 10, duration: 5 },
      ],
      workers: 4,
      onSegmentProgress: (completed, total) => progress.push([completed, total]),
    });

    expect(timestamps).toEqual([1, 21]);
    expect(progress).toEqual([
      [1, 2],
      [2, 2],
    ]);
    expect(mocks.runProcess).toHaveBeenCalledTimes(2);
    for (const call of mocks.runProcess.mock.calls) {
      expect(call[0].args).toContain("-vsync");
      expect(call[0].args).not.toContain("-fps_mode");
    }
  });

  it("selects the supported variable-frame-rate option", async () => {
    mocks.runProcessCapture.mockResolvedValueOnce(
      "-fps_mode[:stream_specifier] set framerate mode",
    );
    await expect(
      resolveFfmpegVfrArgs({ ffmpegPath: "ffmpeg", timeoutMs: 30_000 }),
    ).resolves.toEqual(["-fps_mode", "vfr"]);

    mocks.runProcessCapture.mockResolvedValueOnce("-vsync set video sync method");
    await expect(
      resolveFfmpegVfrArgs({ ffmpegPath: "ffmpeg", timeoutMs: 30_000 }),
    ).resolves.toEqual(["-vsync", "vfr"]);

    mocks.runProcessCapture.mockRejectedValueOnce(new Error("help unavailable"));
    await expect(
      resolveFfmpegVfrArgs({ ffmpegPath: "ffmpeg", timeoutMs: 30_000 }),
    ).resolves.toEqual(["-vsync", "vfr"]);

    expect(mocks.runProcessCapture).toHaveBeenCalledWith({
      command: "ffmpeg",
      args: ["-hide_banner", "-h", "long"],
      timeoutMs: 10_000,
      errorLabel: "ffmpeg",
    });
  });

  it("bounds optional calibration samples independently of the request timeout", async () => {
    mocks.runProcessCaptureBuffer.mockResolvedValue(Buffer.alloc(1024, 128));

    await calibrateSceneThreshold({
      ffmpegPath: "ffmpeg",
      inputPath: "/tmp/video.mp4",
      durationSeconds: 10,
      sampleCount: 3,
      timeoutMs: 120_000,
    });

    expect(mocks.runProcessCaptureBuffer).toHaveBeenCalledTimes(3);
    for (const call of mocks.runProcessCaptureBuffer.mock.calls) {
      expect(call[0].timeoutMs).toBe(10_000);
    }
  });

  it("reports the calibrated threshold when interval fallback replaces zero scene detections", async () => {
    mocks.runProcessCapture.mockResolvedValue(
      JSON.stringify({
        streams: [{ codec_type: "video", width: 1280, height: 720, duration: "10" }],
      }),
    );
    const darkThenLight = Buffer.concat([Buffer.alloc(512, 0), Buffer.alloc(512, 255)]);
    const lightThenDark = Buffer.concat([Buffer.alloc(512, 255), Buffer.alloc(512, 0)]);
    mocks.runProcessCaptureBuffer
      .mockResolvedValueOnce(darkThenLight)
      .mockResolvedValueOnce(lightThenDark)
      .mockResolvedValueOnce(darkThenLight);
    mocks.runProcess.mockResolvedValue(undefined);
    const warnings: string[] = [];

    const result = await detectSlideTimestamps({
      ffmpegPath: "ffmpeg",
      ffprobePath: "ffprobe",
      inputPath: "/tmp/video.mp4",
      sceneThreshold: 0.3,
      autoTuneThreshold: true,
      env: {},
      timeoutMs: 1000,
      warnings,
      workers: 1,
      sampleCount: 3,
    });

    expect(result.timestamps).toEqual([]);
    expect(result.autoTune).toEqual({
      enabled: true,
      chosenThreshold: 0.05,
      confidence: 1,
      strategy: "hash",
    });
    expect(warnings).toEqual(["Auto-tuned scene threshold from 0.3 to 0.05"]);
  });

  it("uses the last valid video duration, then the format duration", async () => {
    const probe = () =>
      probeVideoDuration({ ffprobePath: "ffprobe", inputPath: "fixture.mp4", timeoutMs: 99999 });
    mocks.runProcessCapture.mockResolvedValueOnce(
      JSON.stringify({
        streams: [
          { codec_type: "video", duration: "9" },
          { codec_type: "video", duration: "12.5" },
          { codec_type: "audio", duration: "1" },
          { codec_type: "video", duration: "N/A" },
        ],
        format: { duration: "90" },
      }),
    );
    expect(await probe()).toBe(12.5);
    mocks.runProcessCapture.mockResolvedValueOnce(
      JSON.stringify({ streams: [{ codec_type: "video" }], format: { duration: "90" } }),
    );
    expect(await probe()).toBe(90);
    mocks.runProcessCapture.mockRejectedValueOnce(new Error("boom"));
    expect(await probe()).toBeNull();
  });

  it("spaces scenes before capping placeholder count when duration is unknown", () => {
    const warnings: string[] = [];
    const settings = { maxSlides: 2, minDurationSeconds: 2 };
    expect(selectSlideTimestamps([10, 1.2, 5, 1], null, settings, warnings)).toEqual([1, 5]);
    expect(warnings).toEqual(["Trimmed slides to max 2"]);
    expect(() => selectSlideTimestamps([], null, settings, [])).toThrow("No slides detected");
    expect(selectSlideTimestamps([], 60, settings, [])).toEqual([0, 30]);
    expect(
      selectSlideTimestamps([0, 0.05, 0.25], null, { ...settings, minDurationSeconds: 0 }, []),
    ).toEqual([0, 0.25]);
  });
});
