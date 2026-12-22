import type { LinkPreviewProgressEvent } from "@steipete/summarize-core/content";
import type { CliLocale } from "../../locale.js";
import { formatBytes, formatBytesPerSecond, formatElapsedMs } from "../format.js";
import type { OscProgressController } from "../osc-progress.js";
import type { ThemeRenderer } from "../theme.js";

export type ProgressOptions = {
  locale?: CliLocale;
  spinner: { setText: (text: string) => void; refresh?: () => void };
  oscProgress?: OscProgressController | null;
  theme?: ThemeRenderer | null;
};

export type ProgressRenderer = {
  stop: () => void;
  onProgress: (event: LinkPreviewProgressEvent) => void;
};

export type DownloadState = {
  downloadedBytes: number;
  totalBytes: number | null;
  startedAtMs: number | null;
};

export function downloadFields(state: DownloadState, nowMs: number, locale: CliLocale) {
  const { downloadedBytes, totalBytes, startedAtMs } = state;
  const elapsedMs = startedAtMs === null ? 0 : nowMs - startedAtMs;
  return {
    downloaded: formatBytes(downloadedBytes, locale),
    total:
      totalBytes !== null && totalBytes > 0 && downloadedBytes <= totalBytes
        ? `/${formatBytes(totalBytes, locale)}`
        : "",
    elapsed: formatElapsedMs(elapsedMs, locale),
    rate:
      elapsedMs > 0 && downloadedBytes > 0
        ? `, ${formatBytesPerSecond(downloadedBytes / (elapsedMs / 1000), locale)}`
        : "",
  };
}

export function createProgressDisplay(spinner: ProgressOptions["spinner"]) {
  let ticker: ReturnType<typeof setInterval> | null = null;
  let lastUpdateMs = 0;
  return {
    start(tick: () => void) {
      ticker ??= setInterval(tick, 1000);
    },
    stop() {
      if (ticker) clearInterval(ticker);
      ticker = null;
    },
    update(text: string, force = false) {
      const now = Date.now();
      if (!force && now - lastUpdateMs < 100) return;
      lastUpdateMs = now;
      spinner.setText(text);
    },
  };
}
