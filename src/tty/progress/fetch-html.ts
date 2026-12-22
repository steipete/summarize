import { createCliTranslator } from "../../locale.js";
import {
  createProgressDisplay,
  downloadFields,
  type DownloadState,
  type ProgressOptions,
  type ProgressRenderer,
} from "./display.js";

export function createFetchHtmlProgressRenderer({
  spinner,
  oscProgress,
  theme,
  locale = "en",
}: ProgressOptions): ProgressRenderer {
  const state: DownloadState = { downloadedBytes: 0, totalBytes: null, startedAtMs: null };
  const display = createProgressDisplay(spinner);
  const t = createCliTranslator(
    locale,
    theme
      ? { uiLabel: theme.label, uiDetail: theme.dim, uiValue: theme.value, default: theme.label }
      : undefined,
  );
  const render = () => {
    const fields = downloadFields(state, Date.now(), locale);
    return state.downloadedBytes === 0 && !state.totalBytes
      ? t("progress.fetchConnecting", { elapsed: fields.elapsed })
      : t("progress.fetchTransfer", fields);
  };
  return {
    stop: display.stop,
    onProgress: (event) => {
      if (event.kind === "fetch-html-start") {
        state.downloadedBytes = 0;
        state.totalBytes = null;
        state.startedAtMs = Date.now();
        display.start(() => display.update(render()));
        display.update(t("progress.fetchStart"));
        oscProgress?.setIndeterminate(t("fetching.website"));
        spinner.refresh?.();
        return;
      }

      if (event.kind === "fetch-html-progress") {
        state.downloadedBytes = event.downloadedBytes;
        state.totalBytes = event.totalBytes;
        display.update(render());
        if (typeof state.totalBytes === "number" && state.totalBytes > 0) {
          oscProgress?.setPercent(
            t("fetching.website"),
            (state.downloadedBytes / state.totalBytes) * 100,
          );
        } else {
          oscProgress?.setIndeterminate(t("fetching.website"));
        }
        spinner.refresh?.();
        return;
      }

      if (event.kind === "fetch-html-done") {
        state.downloadedBytes = event.downloadedBytes;
        state.totalBytes = event.totalBytes;
        display.stop();
        oscProgress?.clear();
        display.update(render(), true);
        spinner.refresh?.();
      }
    },
  };
}
