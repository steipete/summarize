import { hasFlag } from "../cli-args.js";
import type { SummarizeConfig } from "../config.js";
import type { InputTarget } from "../content/asset.js";
import { isDirectMediaUrl, isDirectVideoInput } from "../content/index.js";
import { resolveSlideSettings, type SlideSettings } from "../slides/index.js";

export function resolveRunnerSlidesSettings(options: {
  normalizedArgv: string[];
  programOpts: Record<string, unknown>;
  config: SummarizeConfig | null;
  inputTarget: InputTarget;
}): SlideSettings | null {
  const { normalizedArgv, programOpts, config, inputTarget } = options;

  const defaults = config?.slides;
  const disabled = normalizedArgv.includes("--no-slides");
  const thresholdSet = hasFlag(normalizedArgv, "--slides-scene-threshold");
  const setting = (flag: string, value: unknown, configured: unknown) =>
    hasFlag(normalizedArgv, flag) ? value : (configured ?? value);
  const slidesSettings = resolveSlideSettings({
    slides: disabled
      ? programOpts.slides
      : setting("--slides", programOpts.slides, defaults?.enabled),
    slidesOcr: normalizedArgv.includes("--no-slides-ocr")
      ? programOpts.slidesOcr
      : setting("--slides-ocr", programOpts.slidesOcr, disabled ? false : defaults?.ocr),
    slidesDir: setting("--slides-dir", programOpts.slidesDir, defaults?.dir),
    slidesSceneThreshold: thresholdSet
      ? programOpts.slidesSceneThreshold
      : (defaults?.sceneThreshold ?? programOpts.slidesSceneThreshold),
    slidesSceneThresholdExplicit: thresholdSet || typeof defaults?.sceneThreshold === "number",
    slidesMax: setting("--slides-max", programOpts.slidesMax, defaults?.max),
    slidesMinDuration: setting(
      "--slides-min-duration",
      programOpts.slidesMinDuration,
      defaults?.minDuration,
    ),
    cwd: process.cwd(),
  });

  if (!slidesSettings) return null;

  if (inputTarget.kind === "stdin") {
    throw new Error("--slides is only supported for URLs or local video files");
  }

  if (
    (inputTarget.kind === "file" && !isDirectVideoInput(inputTarget.filePath)) ||
    (inputTarget.kind === "url" &&
      isDirectMediaUrl(inputTarget.url) &&
      !isDirectVideoInput(inputTarget.url))
  ) {
    throw new Error("--slides is only supported for video URLs or local video files");
  }

  return slidesSettings;
}
