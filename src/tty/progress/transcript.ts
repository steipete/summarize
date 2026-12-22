import { createProgressDisplay, type ProgressOptions, type ProgressRenderer } from "./display.js";
import {
  applyTranscriptProgressEvent,
  createTranscriptProgressState,
  renderTranscriptLine,
  renderTranscriptSimple,
  resolveTranscriptOscPayload,
} from "./transcript-state.js";

export function createTranscriptProgressRenderer({
  spinner,
  oscProgress,
  theme,
  locale = /* i18n-ignore: Default locale code for message/number formatting. */ "en",
}: ProgressOptions): ProgressRenderer {
  const state = createTranscriptProgressState();
  const display = createProgressDisplay(spinner);
  const renderActiveLine = () =>
    renderTranscriptLine(state, {
      nowMs: Date.now(),
      theme,
      locale,
    }) ?? "";

  const updateOsc = () => {
    if (!oscProgress) return;
    const payload = resolveTranscriptOscPayload(state, locale);
    if (!payload) return;
    if (typeof payload.percent === "number") {
      oscProgress.setPercent(payload.label, payload.percent);
    } else {
      oscProgress.setIndeterminate(payload.label);
    }
    spinner.refresh?.();
  };

  const tick = () => {
    display.update(renderActiveLine());
    updateOsc();
  };
  return {
    stop: display.stop,
    onProgress(event) {
      switch (event.kind) {
        case "transcript-media-download-start":
        case "transcript-whisper-start":
          applyTranscriptProgressEvent(state, event, Date.now());
          display.stop();
          display.start(tick);
          display.update(
            event.kind === "transcript-media-download-start"
              ? (renderTranscriptSimple(state, theme, locale) ?? "")
              : renderActiveLine(),
            true,
          );
          updateOsc();
          break;
        case "transcript-media-download-progress":
        case "transcript-whisper-progress":
          applyTranscriptProgressEvent(state, event, Date.now());
          tick();
          break;
        case "transcript-media-download-done":
          applyTranscriptProgressEvent(state, event, Date.now());
          display.stop();
          display.update(renderActiveLine(), true);
          updateOsc();
          break;
      }
    },
  };
}
