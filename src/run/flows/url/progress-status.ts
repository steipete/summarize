import { type CliLocale, createCliTranslator } from "../../../locale.js";
import type { OscProgressController } from "../../../tty/osc-progress.js";
const SLIDE_REPAINT_INTERVAL_MS = 100;

export function createUrlProgressStatus({
  enabled,
  spinner,
  oscProgress,
  now = () => Date.now(),
  locale = "en",
}: {
  locale?: CliLocale;
  enabled: boolean;
  spinner: { setText: (text: string) => void; refresh?: () => void };
  oscProgress: OscProgressController;
  now?: () => number;
}) {
  let summaryText: string | null = null;
  let slideRenderedAt: number | null = null;
  const t = createCliTranslator(locale);

  const render = (text: string | null) => {
    if (!enabled || !text) return;
    spinner.setText(text);
  };
  const refresh = () => {
    if (!enabled) return;
    spinner.refresh?.();
  };

  return {
    setSummary(text: string, oscLabel?: string | null) {
      summaryText = text;
      if (slideRenderedAt === null) render(text);
      if (oscLabel) {
        oscProgress.setIndeterminate(oscLabel);
        refresh();
      }
    },
    setSlides(text: string, percent?: number | null) {
      const time = now();
      if (slideRenderedAt === null || time - slideRenderedAt >= SLIDE_REPAINT_INTERVAL_MS) {
        slideRenderedAt = time;
        render(text);
      }
      if (typeof percent === "number" && Number.isFinite(percent)) {
        oscProgress.setPercent(t("slides"), Math.max(0, Math.min(100, percent)));
      } else {
        oscProgress.setIndeterminate(t("slides"));
      }
      refresh();
    },
    clearSlides() {
      slideRenderedAt = null;
      if (summaryText) {
        render(summaryText);
        oscProgress.setIndeterminate(t("summarizing"));
        refresh();
      }
    },
  };
}
