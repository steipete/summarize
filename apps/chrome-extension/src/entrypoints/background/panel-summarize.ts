import {
  combineBrowserMedia,
  EMBEDDED_VIDEO_ARTICLE_THRESHOLD,
  MIN_HTML_CONTENT_CHARACTERS,
  selectBrowserCaptionMode,
} from "@steipete/summarize-core/content/browser-html";
import {
  isDirectMediaUrl,
  isLoomVideoUrl,
  isYouTubeVideoUrl,
  shouldPreferUrlMode,
} from "@steipete/summarize-core/content/url";
import { buildBrowserSummaryPayload } from "../../lib/browser-summary";
import { daemonOrigin } from "../../lib/daemon-url";
import {
  message as uiMessage,
  readLocalizedMessage,
  resolveText,
  type LocalizedDescriptor,
  type LocalizedText,
} from "../../lib/i18n";
import { planMediaExtraction } from "../../lib/media-extraction-plan";
import { resolveSummaryExecution } from "../../lib/model-routing";
import type { BgToPanel, RunStart } from "../../lib/panel-contracts";
import { normalizePanelUrl } from "../../lib/panel-url";
import type { Settings } from "../../lib/settings";
import type { BrowserLocalMediaTranscript } from "./browser-local-transcript";
import { createCachedExtract, type CachedExtract } from "./cached-extract";
import type { ExtractResponse } from "./content-script-bridge";
import type { ContextMenuTarget } from "./context-menu";
import type { ExtractorContext } from "./extractors/router";
import { fetchDaemonExtract } from "./extractors/url-daemon";
import { ensurePreparedPanelTranscript, preparePanelContent } from "./panel-content-preparation";
import { summarizePanelDirectly } from "./panel-direct-summary";
import { startPanelDaemonSummary } from "./panel-summary-daemon";
import {
  beginSummaryRequest,
  createSummaryRunId,
  recordActiveSummaryRun,
  shouldSkipSummaryRequest,
  type BackgroundSummarizeSession,
} from "./panel-summary-session";
import type { BrowserYoutubeLocalTranscript } from "./youtube-local-transcript";
import { extractYouTubeTranscriptInTab } from "./youtube-transcript";

type StoreLike<Session extends BackgroundSummarizeSession> = {
  isPanelOpen: (session: Session) => boolean;
  setCachedExtract: (tabId: number, value: CachedExtract) => void;
};

type SendFn = (
  msg: Extract<BgToPanel, { type: "run:error" | "run:start" | "slides:run" | "run:snapshot" }>,
) => void;

function resolveBrowserAiLength(value: string): "short" | "medium" | "long" {
  if (value === "short" || value === "medium") return value;
  return "long";
}

export async function summarizeActiveTab<Session extends BackgroundSummarizeSession>({
  session,
  reason,
  opts,
  loadSettings,
  emitState,
  getActiveTab,
  canSummarizeUrl,
  panelSessionStore,
  sendStatus,
  send,
  fetchImpl,
  daemonFetchImpl = fetchImpl,
  extractFromTab,
  urlsMatch,
  buildSummarizeRequestBody,
  friendlyFetchError,
  isDaemonUnreachableError,
  logPanel,
  transcribeYouTubeLocally = async () => ({
    ok: false,
    error: resolveText(uiMessage("error.localTranscriptUnavailable", { kind: "youtube" }), "en"),
    localized: uiMessage("error.localTranscriptUnavailable", { kind: "youtube" }),
  }),
  transcribeMediaLocally = async () => ({
    ok: false,
    error: resolveText(uiMessage("error.localTranscriptUnavailable", { kind: "media" }), "en"),
    localized: uiMessage("error.localTranscriptUnavailable", { kind: "media" }),
  }),
  extractYouTubeTranscript = extractYouTubeTranscriptInTab,
  youtubeTranscriptTimeoutMs = 12_000,
}: {
  session: Session;
  reason: string;
  opts?: { refresh?: boolean; inputMode?: "page" | "video"; expectedTab?: ContextMenuTarget };
  loadSettings: () => Promise<Settings>;
  emitState: (session: Session, status: string) => Promise<void>;
  getActiveTab: (windowId?: number, requireActive?: boolean) => Promise<chrome.tabs.Tab | null>;
  canSummarizeUrl: (url?: string | null) => boolean;
  panelSessionStore: StoreLike<Session>;
  sendStatus: (status: LocalizedText) => void;
  send: SendFn;
  fetchImpl: typeof fetch;
  daemonFetchImpl?: typeof fetch;
  extractFromTab: ExtractorContext["extractFromTab"];
  urlsMatch: (left: string, right: string) => boolean;
  buildSummarizeRequestBody: (args: {
    extracted: ExtractResponse & { ok: true };
    settings: Settings;
    noCache: boolean;
    inputMode?: "page" | "video";
    timestamps: boolean;
    slides:
      | { enabled: false }
      | {
          enabled: true;
          ocr: boolean;
          maxSlides: number | null;
          minDurationSeconds: number | null;
        };
  }) => Record<string, unknown>;
  friendlyFetchError: typeof import("./daemon-client").friendlyFetchError;
  isDaemonUnreachableError: (error: unknown) => boolean;
  logPanel: (event: string, detail?: Record<string, unknown>) => void;
  transcribeYouTubeLocally?: (args: {
    tabId: number;
    maxChars: number;
    onStatus?: ((status: string) => void) | null;
  }) => Promise<BrowserYoutubeLocalTranscript>;
  transcribeMediaLocally?: (args: {
    maxChars: number;
    onStatus?: ((status: string) => void) | null;
    tabId: number;
    tabUrl: string;
  }) => Promise<BrowserLocalMediaTranscript>;
  extractYouTubeTranscript?: typeof extractYouTubeTranscriptInTab;
  youtubeTranscriptTimeoutMs?: number;
}) {
  if (!panelSessionStore.isPanelOpen(session)) return;

  const settings = await loadSettings();
  const summaryExecution = resolveSummaryExecution(settings);
  const isManual = reason === "manual" || reason === "refresh" || reason === "length-change";
  if (!isManual && !settings.autoSummarize) return;
  const useStandaloneExtraction = summaryExecution !== "daemon";
  if (summaryExecution === "daemon" && !settings.token.trim()) {
    await emitState(session, "");
    sendStatus(uiMessage("setup.required.missing.token"));
    return;
  }

  if (reason === "spa-nav" || reason === "tab-url-change") {
    await new Promise((resolve) => setTimeout(resolve, 220));
  }

  const tab = await getActiveTab(session.windowId, Boolean(opts?.expectedTab));
  if (!tab?.id || !canSummarizeUrl(tab.url)) return;
  if (opts?.expectedTab && (tab.id !== opts.expectedTab.id || tab.url !== opts.expectedTab.url))
    return;
  const tabId = tab.id;
  const tabUrl = tab.url ?? "";
  const explicitMode = opts?.inputMode ?? (settings.requestMode === "page" ? "page" : undefined);
  const extractionPlan = planMediaExtraction({
    url: tabUrl,
    requestedInputMode: explicitMode,
  });
  // Keep long Bilibili transcripts out of article and embedded clip detection.
  const selectedMode = extractionPlan.directBilibiliTranscript ? "video" : explicitMode;
  const requestedInputMode = extractionPlan.inputMode;
  const prefersUrlModeForTab = extractionPlan.prefersUrlMode;
  // Daemon slides require URL mode, which discards the tab's captions on Bilibili BV pages.
  const slidesEnabled =
    settings.slidesEnabled &&
    !(extractionPlan.directBilibiliTranscript && settings.slideRuntime === "daemon");
  const requestedWantsSlides =
    slidesEnabled &&
    requestedInputMode !== "page" &&
    (requestedInputMode === "video" || prefersUrlModeForTab);
  const requestedRun = {
    url: tabUrl,
    inputMode: requestedInputMode,
    slides: requestedWantsSlides,
  };
  if (
    shouldSkipSummaryRequest({
      session,
      request: requestedRun,
      refresh: Boolean(opts?.refresh),
      reason,
      standaloneExtraction: useStandaloneExtraction,
      autoSummarize: settings.autoSummarize,
      manual: isManual,
      urlsMatch,
    })
  ) {
    sendStatus("");
    return;
  }

  const {
    controller,
    isSuperseded,
    clear: clearCurrentRun,
  } = beginSummaryRequest(session, requestedRun);

  // Keep enough text to classify both sources before sharing a small output budget.
  const selectionSettings =
    useStandaloneExtraction &&
    !selectedMode &&
    !isYouTubeVideoUrl(tabUrl) &&
    !isDirectMediaUrl(tabUrl) &&
    settings.maxChars > 0 &&
    settings.maxChars < EMBEDDED_VIDEO_ARTICLE_THRESHOLD
      ? { ...settings, maxChars: EMBEDDED_VIDEO_ARTICLE_THRESHOLD }
      : settings;
  const prepared = await preparePanelContent({
    tab: { id: tab.id, url: tabUrl, title: tab.title },
    tabUrl,
    settings: selectionSettings,
    reason,
    refresh: Boolean(opts?.refresh),
    requestedInputMode,
    useBrowserSummary: useStandaloneExtraction,
    panelOpen: () => panelSessionStore.isPanelOpen(session),
    isSuperseded,
    signal: controller.signal,
    fetchImpl,
    daemonFetchImpl,
    extractFromTab,
    sendStatus,
    logPanel,
    urlsMatch,
    extractYouTubeTranscript,
    youtubeTranscriptTimeoutMs,
  });
  if (prepared.kind === "stale") {
    clearCurrentRun();
    sendStatus("");
    return;
  }
  if (prepared.kind === "superseded" || isSuperseded()) return;

  const reportExtractionError = (localized: LocalizedDescriptor) => {
    send({ type: "run:error", message: resolveText(localized, "en"), localized });
    sendStatus(uiMessage("error.message", { error: localized }));
    clearCurrentRun();
  };
  if (prepared.kind === "blocked") return reportExtractionError(prepared.message);

  let preparedContent = prepared.content;
  let resolvedPayload = preparedContent.payload;
  const resolvedTitle = preparedContent.title;
  let browserTranscriptTimedText = preparedContent.transcriptTimedText;
  const { media, url, text, truncated, captions } = resolvedPayload;
  const preferUrl = shouldPreferUrlMode(url);
  const inferMedia =
    !isLoomVideoUrl(url) &&
    (media?.hasVideo || media?.hasAudio || media?.hasCaptions) &&
    (preferUrl ||
      media.primary ||
      (!truncated && text.trim().length < MIN_HTML_CONTENT_CHARACTERS));
  const effectiveInputMode =
    selectedMode ?? (inferMedia || isYouTubeVideoUrl(url) ? "video" : undefined);
  const ensureLocalBrowserTranscript = async () => {
    preparedContent = await ensurePreparedPanelTranscript({
      content: preparedContent,
      tab: { id: tabId, url: tabUrl, title: tab.title },
      tabUrl,
      settings: selectionSettings,
      requestedInputMode: effectiveInputMode ?? requestedInputMode,
      sendStatus,
      logPanel,
      urlsMatch,
      transcribeYouTubeLocally,
      transcribeMediaLocally,
    });
    resolvedPayload = preparedContent.payload;
    browserTranscriptTimedText = preparedContent.transcriptTimedText;
  };
  const pageMedia = !isLoomVideoUrl(url) && !isYouTubeVideoUrl(url) && !isDirectMediaUrl(url);
  const autoMedia = !selectedMode && inferMedia && pageMedia;
  const useLoadedCaptions =
    captions &&
    pageMedia &&
    effectiveInputMode !== "page" &&
    (useStandaloneExtraction || (!selectedMode && !preferUrl && settings.requestMode !== "url"));
  if (useLoadedCaptions) {
    resolvedPayload = { ...resolvedPayload, text: captions.text, truncated: captions.truncated };
    browserTranscriptTimedText = captions.timed.text;
  } else if (useStandaloneExtraction && effectiveInputMode !== "page") {
    await ensureLocalBrowserTranscript();
    if (isSuperseded()) return;
  }
  if (!selectedMode && pageMedia && resolvedPayload.text !== text) {
    const choice = useLoadedCaptions
      ? captions.mode
      : selectBrowserCaptionMode(text, resolvedPayload.text, Boolean(inferMedia));
    if (settings.summaryTimestamps && browserTranscriptTimedText && choice !== "off") {
      resolvedPayload = {
        ...resolvedPayload,
        text: browserTranscriptTimedText,
        truncated: resolvedPayload.truncated || Boolean(captions?.timed.truncated),
      };
    }
    const combined = combineBrowserMedia(text, resolvedPayload.text, settings.maxChars, choice);
    if (combined) {
      resolvedPayload = {
        ...resolvedPayload,
        text: combined.content,
        truncated:
          truncated ||
          combined.truncated ||
          (combined.content !== text && resolvedPayload.truncated),
      };
      // Timed text would replace the combined source in browser and direct prompts.
      browserTranscriptTimedText = null;
    }
  }
  // The daemon can read disabled tracks and identify primary YouTube embeds.
  // Keep visible article text unless it can supply a usable selection.
  let confirmedYouTubeEmbed = false;
  if (
    !useStandaloneExtraction &&
    !selectedMode &&
    !inferMedia &&
    pageMedia &&
    (media?.hasCaptions || media?.youtubeEmbed) &&
    (!captions || (media.youtubeEmbed && captions.mode === "off")) &&
    settings.requestMode !== "url" &&
    /^https?:/i.test(url)
  ) {
    const extracted = await fetchDaemonExtract(
      daemonOrigin(settings.daemonPort),
      {
        fetchImpl: daemonFetchImpl,
        url,
        title: resolvedTitle,
        token: settings.token,
        maxChars: settings.maxChars,
        noCache: opts?.refresh,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8_000)]),
      },
      settings,
    ).catch(() => null);
    if (isSuperseded()) return;
    const selection = extracted?.diagnostics?.embeddedVideo;
    const sameDocument =
      extracted?.url && normalizePanelUrl(extracted.url) === normalizePanelUrl(url);
    confirmedYouTubeEmbed = Boolean(
      sameDocument &&
      media.youtubeEmbed &&
      selection?.source !== "track" &&
      selection?.confidence === "high",
    );
    if (
      extracted?.content &&
      sameDocument &&
      ((selection?.source === "track" && selection.composition === "both") ||
        (confirmedYouTubeEmbed && selection?.used))
    ) {
      resolvedPayload = {
        ...resolvedPayload,
        text: extracted.content,
        truncated: Boolean(extracted.truncated),
      };
    }
  }
  if (useStandaloneExtraction) {
    if (selectionSettings !== settings && resolvedPayload.text.length > settings.maxChars) {
      resolvedPayload = {
        ...resolvedPayload,
        text: resolvedPayload.text.slice(0, settings.maxChars),
        truncated: true,
      };
      browserTranscriptTimedText = null;
    }
    const browserExtractionPlan = planMediaExtraction({
      url: resolvedPayload.url,
      requestedInputMode: effectiveInputMode ?? requestedInputMode,
    });
    const requiresMediaTranscript =
      browserExtractionPlan.isYouTubeVideo ||
      isDirectMediaUrl(resolvedPayload.url) ||
      (Boolean(resolvedPayload.media?.hasVideo || resolvedPayload.media?.hasAudio) &&
        !(autoMedia && text.trim().length >= MIN_HTML_CONTENT_CHARACTERS));
    const localTranscriptMessage = readLocalizedMessage(preparedContent.localTranscriptMessage);
    const localTranscriptError =
      localTranscriptMessage ?? preparedContent.localTranscriptError?.trim().replace(/[.!?]+$/, "");
    const browserError =
      localTranscriptMessage?.key === "error.bilibiliCaptionsUnavailable" && requiresMediaTranscript
        ? localTranscriptMessage
        : localTranscriptError && requiresMediaTranscript
          ? uiMessage("error.standalone", { kind: "failed", error: localTranscriptError })
          : resolvedPayload.text.trim().length === 0
            ? browserExtractionPlan.localTranscriptKind
              ? uiMessage("error.standalone", { kind: "noTranscript", error: "" })
              : uiMessage("error.standalone", { kind: "noText", error: "" })
            : null;
    if (browserError) return reportExtractionError(browserError);
  }
  const mediaRun =
    confirmedYouTubeEmbed ||
    effectiveInputMode === "video" ||
    (effectiveInputMode !== "page" && preferUrl);
  const wantsSummaryTimestamps = settings.summaryTimestamps && mediaRun;
  const wantsSlides = slidesEnabled && mediaRun;
  const wantsDaemonSlides = wantsSlides && settings.slideRuntime === "daemon";
  const summaryTimestamps = wantsSummaryTimestamps || wantsSlides;

  logPanel("summarize:start", {
    reason,
    url: resolvedPayload.url,
    inputMode: effectiveInputMode ?? null,
    wantsSummaryTimestamps: summaryTimestamps,
    wantsSlides,
    wantsDaemonSlides,
    slideRuntime: settings.slideRuntime,
    summaryRuntime: settings.summaryRuntime,
    wantsParallelSlides: false,
  });

  const cacheResolvedPayload = () => {
    panelSessionStore.setCachedExtract(
      tabId,
      createCachedExtract({
        extracted: resolvedPayload,
        source: preparedContent.source,
        diagnostics: preparedContent.diagnostics,
        title: resolvedTitle,
        transcript: browserTranscriptTimedText
          ? {
              timedText: browserTranscriptTimedText,
              text: resolvedPayload.text,
              source:
                preparedContent.diagnostics?.strategy === "bilibili-captions"
                  ? "bilibili-captions"
                  : "browser",
              provider: preparedContent.diagnostics?.transcript?.provider ?? "browser",
            }
          : null,
      }),
    );
  };
  cacheResolvedPayload();

  const daemonSlidesConfig = wantsDaemonSlides
    ? {
        enabled: true as const,
        ocr: settings.slidesOcrEnabled,
        maxSlides: null,
        minDurationSeconds: null,
      }
    : { enabled: false as const };
  const startStandaloneDaemonSlides = async () => {
    if (!wantsDaemonSlides) return;
    if (!settings.token.trim()) {
      send({
        type: "slides:run",
        ok: false,
        error: resolveText(uiMessage("error.daemonSlidesToken"), "en"),
        localized: uiMessage("error.daemonSlidesToken"),
      });
      return;
    }

    sendStatus(uiMessage("progress.daemonSlides"));
    try {
      const id = await startPanelDaemonSummary({
        extracted: resolvedPayload,
        settings: { ...settings, model: "auto" },
        noCache: Boolean(opts?.refresh),
        inputMode: effectiveInputMode,
        timestamps: true,
        slides: daemonSlidesConfig,
        signal: controller.signal,
        fetchImpl: daemonFetchImpl,
        buildSummarizeRequestBody,
        log: logPanel,
      });
      if (isSuperseded()) return;
      session.daemonStatus.markReady();
      send({
        type: "slides:run",
        ok: true,
        runId: id,
        url: resolvedPayload.url,
      });
      sendStatus("");
    } catch (error) {
      if (isSuperseded()) return;
      const { message, localized } = friendlyFetchError(error, "daemonSlides");
      send({ type: "slides:run", ok: false, error: message, localized });
      sendStatus(uiMessage("error.slidesFailed", { error: localized }));
    }
  };

  const sendBrowserSummarySnapshot = () => {
    const run: RunStart = {
      id: createSummaryRunId("browser"),
      url: resolvedPayload.url,
      title: resolvedTitle,
      model: "Browser",
      reason,
      slides: wantsSlides,
    };
    recordActiveSummaryRun({ session, run, request: requestedRun });
    const browserSummary = buildBrowserSummaryPayload({
      title: resolvedTitle,
      text: resolvedPayload.text,
      transcriptTimedText: browserTranscriptTimedText,
    });
    sendStatus("");
    send({
      type: "run:snapshot",
      run,
      markdown: browserSummary.markdown,
      browserAi: {
        text: browserSummary.sourceText,
        length: resolveBrowserAiLength(settings.length),
        keyMoments: browserSummary.keyMoments,
      },
    });
  };

  if (summaryExecution === "browser") {
    sendBrowserSummarySnapshot();
    await startStandaloneDaemonSlides();
    clearCurrentRun();
    return;
  }

  if (summaryExecution === "direct") {
    sendStatus(uiMessage("progress.provider"));
    try {
      const result = await summarizePanelDirectly({
        extracted: resolvedPayload,
        title: resolvedTitle,
        transcriptTimedText: browserTranscriptTimedText,
        settings,
        signal: controller.signal,
        fetchImpl,
      });
      if (isSuperseded()) return;
      const run: RunStart = {
        id: createSummaryRunId("direct"),
        url: resolvedPayload.url,
        title: resolvedTitle,
        model: result.model,
        reason,
        slides: wantsSlides,
      };
      recordActiveSummaryRun({ session, run, request: requestedRun });
      sendStatus("");
      send({ type: "run:snapshot", run, markdown: result.text });
      await startStandaloneDaemonSlides();
      clearCurrentRun();
      return;
    } catch (error) {
      if (isSuperseded()) return;
      const { message, localized } = friendlyFetchError(error, "directProvider");
      send({ type: "run:error", message, localized });
      sendStatus(uiMessage("error.message", { error: localized }));
      clearCurrentRun();
      return;
    }
  }

  sendStatus(uiMessage("connecting"));
  session.inflightUrl = resolvedPayload.url;

  let id: string;
  try {
    // A disabled track may have no browser cues. Let the daemon combine it with
    // show notes. Thin pages still need the audio fallback if captions fail.
    const hasShowNotes = truncated || text.length >= EMBEDDED_VIDEO_ARTICLE_THRESHOLD;
    const autoCaptions =
      (confirmedYouTubeEmbed && wantsDaemonSlides) ||
      (autoMedia && (media?.youtubeEmbed || (media?.hasCaptions && hasShowNotes)));
    // Runtime-injected tracks may only be available in the active tab. Daemon
    // slide extraction still needs the URL, just as it does for YouTube.
    const requestInputMode =
      (browserTranscriptTimedText || useLoadedCaptions) &&
      resolvedPayload.text.trim().length > 0 &&
      !wantsDaemonSlides
        ? "page"
        : autoCaptions
          ? undefined
          : effectiveInputMode;
    id = await startPanelDaemonSummary({
      extracted: resolvedPayload,
      settings: autoCaptions ? { ...settings, requestMode: "url" } : settings,
      noCache: Boolean(opts?.refresh),
      inputMode: requestInputMode,
      timestamps: summaryTimestamps,
      slides: daemonSlidesConfig,
      signal: controller.signal,
      fetchImpl: daemonFetchImpl,
      buildSummarizeRequestBody,
      log: logPanel,
    });
    if (isSuperseded()) return;
    session.daemonStatus.markReady();
  } catch (err) {
    if (isSuperseded()) return;
    const { message, localized } = friendlyFetchError(err, "daemonRequest");
    send({ type: "run:error", message, localized });
    sendStatus(uiMessage("error.message", { error: localized }));
    session.inflightUrl = null;
    session.inflightRequest = null;
    if (!isManual && isDaemonUnreachableError(err)) {
      session.daemonRecovery.recordFailure(resolvedPayload.url);
    }
    return;
  }

  const run: RunStart = {
    id,
    url: resolvedPayload.url,
    title: resolvedTitle,
    model: settings.model,
    reason,
    slides: wantsDaemonSlides,
  };
  session.activeSummaryRun = {
    run,
    startedAt: Date.now(),
    inputMode: requestedInputMode,
    slides: requestedWantsSlides,
  };
  session.inflightRequest = null;
  send({ type: "run:start", run });
}
