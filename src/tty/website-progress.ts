import { createCliTranslator } from "../locale.js";
import { formatBytes } from "./format.js";
import type { ProgressOptions, ProgressRenderer } from "./progress/display.js";
import { createFetchHtmlProgressRenderer } from "./progress/fetch-html.js";
import { createTranscriptProgressRenderer } from "./progress/transcript.js";

export function createWebsiteProgress({
  enabled,
  spinner,
  oscProgress,
  theme,
  locale = "en",
}: ProgressOptions & { enabled: boolean }): ProgressRenderer | null {
  if (!enabled) return null;

  const options = { spinner, oscProgress, theme, locale };
  const fetchRenderer = createFetchHtmlProgressRenderer(options);
  const transcriptRenderer = createTranscriptProgressRenderer(options);
  const t = createCliTranslator(locale);
  const renderMessage = (key: Parameters<typeof t>[0], values: Parameters<typeof t>[1] = {}) => {
    const text = t(key, values);
    return theme ? theme.label(text) : text;
  };
  const renderTweetCliLabel = (client?: "xurl" | "bird" | null) =>
    client === "xurl" ? "Xurl" : client === "bird" ? "Bird" : "X";

  const stopAll = () => {
    fetchRenderer.stop();
    transcriptRenderer.stop();
  };

  return {
    stop: stopAll,
    onProgress: (event) => {
      fetchRenderer.onProgress(event);
      transcriptRenderer.onProgress(event);

      if (event.kind === "bird-start") {
        stopAll();
        spinner.setText(
          renderMessage("progress.tweet.reading", { provider: renderTweetCliLabel(event.client) }),
        );
        return;
      }

      if (
        event.kind === "bird-done" ||
        event.kind === "nitter-done" ||
        event.kind === "twitter-syndication-done" ||
        event.kind === "firecrawl-done"
      ) {
        stopAll();
        const provider =
          event.kind === "bird-done"
            ? renderTweetCliLabel(event.client)
            : event.kind === "nitter-done"
              ? "Nitter"
              : event.kind === "firecrawl-done"
                ? "Firecrawl"
                : "X";
        const bytes = event.kind === "firecrawl-done" ? event.markdownBytes : event.textBytes;
        if (event.ok && typeof bytes === "number") {
          spinner.setText(
            renderMessage("progress.received", { provider, size: formatBytes(bytes, locale) }),
          );
        } else if (event.kind === "twitter-syndication-done") {
          spinner.setText(renderMessage("x.syndication.failed.fallback"));
        } else if (event.kind === "firecrawl-done") {
          spinner.setText(renderMessage("progress.noContentFallback", { provider }));
        } else {
          spinner.setText(renderMessage("progress.failedFallback", { provider }));
        }
        return;
      }

      if (event.kind === "nitter-start") {
        stopAll();
        spinner.setText(renderMessage("progress.fetching", { provider: "Nitter" }));
        return;
      }

      if (event.kind === "twitter-syndication-start") {
        stopAll();
        spinner.setText(renderMessage("x.fetching.via.syndication.api"));
        return;
      }

      if (event.kind === "firecrawl-start") {
        stopAll();
        const reason = event.reason ?? "";
        const lower = reason.toLowerCase();
        const reasonKind = lower.includes("forced")
          ? "forced"
          : lower.includes(
                /* i18n-ignore: Legacy core extraction reason, translated through reasonKind. */ "html fetch failed",
              )
            ? "fetchFailed"
            : lower.includes("blocked") || lower.includes("thin")
              ? "blocked"
              : "other";
        spinner.setText(
          renderMessage("progress.scraping", { reason, reasonKind, hasReason: Boolean(reason) }),
        );
        return;
      }

      if (event.kind === "transcript-start") {
        stopAll();
        // i18n-ignore: Legacy core progress hints; typed stage IDs take precedence.
        const stage =
          event.stage ??
          (event.hint === "YouTube: resolving transcript" ||
          event.hint === "Podcast: resolving transcript"
            ? "resolve"
            : null);
        if (stage)
          spinner.setText(
            renderMessage("progress.transcriptHint", { stage, service: event.service }),
          );
        else if (event.hint)
          spinner.setText(theme ? theme.label(`${event.hint}…`) : `${event.hint}…`);
        else spinner.setText(renderMessage("progress.transcribing"));
        return;
      }

      if (event.kind === "transcript-done") {
        stopAll();
        if (event.ok) {
          spinner.setText(renderMessage("progress.transcribed"));
          return;
        }
        spinner.setText(renderMessage("progress.transcriptUnavailable"));
      }
    },
  };
}
