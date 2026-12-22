import { message as uiMessage, type LocalizedText } from "../../lib/i18n";
import type { SseSlidesData } from "../../lib/runtime-contracts";
import {
  createBrowserAiSlidesRuntime,
  shouldUseBrowserAiForSlides,
} from "./browser-ai-slides-runtime";
import type { createBrowserAiSummaryRuntime } from "./browser-ai-summary-runtime";
import { createSlidesHydrator } from "./slides-hydrator";
import { createSlidesRunRuntime } from "./slides-run-runtime";
import { createSlidesSummaryController } from "./slides-summary-controller";
import type { PanelState } from "./types";

export function createSidepanelSlidesRuntime({
  applySlidesPayload,
  browserAi,
  clearSummarySource,
  panelState,

  friendlyFetchError,
  getLengthValue,
  getToken,
  resolveLocalSlides,
  getTranscriptTimedText,
  headerSetStatus,
  hideSlideNotice,
  isStreaming,
  panelUrlsMatch,
  refreshSummarizeControl,
  renderInlineSlidesFallback,
  renderMarkdown,
  schedulePanelCacheSync,
  setSlidesBusy,
  showSlideNotice,
  updateSlideSummaryFromMarkdown,
}: {
  applySlidesPayload: (data: SseSlidesData) => void;
  browserAi: ReturnType<typeof createBrowserAiSummaryRuntime>;
  clearSummarySource: () => void;
  panelState: PanelState;

  friendlyFetchError: typeof import("./setup-runtime").friendlyFetchError;
  getLengthValue: () => string;
  getToken: () => Promise<string>;
  resolveLocalSlides?: (runId: string) => Promise<SseSlidesData | null>;
  getTranscriptTimedText: () => string | null;
  headerSetStatus: (text: LocalizedText) => void;
  hideSlideNotice: () => void;
  isStreaming: () => boolean;
  panelUrlsMatch: Parameters<typeof createSlidesSummaryController>[0]["panelUrlsMatch"];
  refreshSummarizeControl: () => void;
  renderInlineSlidesFallback: () => void;
  renderMarkdown: (markdown: string) => void;
  schedulePanelCacheSync: () => void;
  setSlidesBusy: (value: boolean) => void;
  showSlideNotice: (message: LocalizedText, opts?: { allowRetry?: boolean }) => void;
  updateSlideSummaryFromMarkdown: Parameters<
    typeof createSlidesSummaryController
  >[0]["updateSlideSummaryFromMarkdown"];
}) {
  const slidesSummaryController = createSlidesSummaryController({
    getToken,
    friendlyFetchError,
    panelUrlsMatch,
    getPanelState: () => panelState,
    getUiState: () => panelState.ui,
    getActiveTabUrl: () => panelState.navigation.activeTabUrl,
    getInputMode: () => panelState.slidesSession.inputMode,
    getInputModeOverride: () => panelState.slidesSession.inputModeOverride,
    getSlidesEnabled: () => panelState.slidesSession.slidesEnabled,
    getLengthValue,
    getTranscriptTimedText,
    clearSummarySource,
    updateSlideSummaryFromMarkdown,
    renderMarkdown,
    renderInlineSlidesFallback,
  });

  const browserAiSlidesRuntime = createBrowserAiSlidesRuntime({
    panelState,
    browserAi,
    getTranscriptTimedText,
    applyGeneratedSummary: slidesSummaryController.applyGeneratedSummary,
    schedulePanelCacheSync,
  });

  const slidesHydrator = createSlidesHydrator({
    getToken,
    resolveLocalSlides,
    onSlides: (data) => {
      applySlidesPayload(data);
      slidesSummaryController.maybeApplyPending();
      const markdown = slidesSummaryController.getMarkdown();
      if (markdown.trim()) {
        slidesSummaryController.applyMarkdown(markdown);
      }
    },
    onStatus: (text, message) => {
      slidesRunRuntime.handleSlidesStatus(text, message);
    },
    onError: (err) => {
      const message = friendlyFetchError(err, uiMessage("error.slidesStream"));
      showSlideNotice(message, { allowRetry: true });
      setSlidesBusy(false);
      if (!isStreaming()) {
        headerSetStatus("");
      }
      void slidesHydrator.hydrateSnapshot();
      return message;
    },
    onSnapshotError: (err) => {
      const message = err instanceof Error ? err.message : String(err);
      console.debug("[summarize] slides snapshot failed", message);
    },
    onDone: () => {
      setSlidesBusy(false);
      if (panelState.phase === "idle") {
        headerSetStatus("");
      }
    },
  });

  const slidesRunRuntime = createSlidesRunRuntime({
    panelState,
    refreshSummarizeControl,
    hideSlideNotice,
    setSlidesBusy,
    schedulePanelCacheSync,
    isSlidesHydratorStreaming: slidesHydrator.isStreaming,
    startSlidesHydrator: (runId, opts) => {
      void slidesHydrator.start(runId, opts);
    },
    stopSlidesHydrator: slidesHydrator.stop,
    startSlidesSummaryController: (payload) => {
      browserAiSlidesRuntime.cancel();
      void slidesSummaryController.start(payload);
    },
    stopSlidesSummaryController: () => {
      browserAiSlidesRuntime.cancel();
      slidesSummaryController.stop();
    },
    getSlidesSummaryRunId: slidesSummaryController.getRunId,
    setSlidesSummaryRunId: slidesSummaryController.setRunId,
    setSlidesSummaryUrl: slidesSummaryController.setUrl,
    resetSlidesSummaryState: slidesSummaryController.resetSummaryState,
    setSlidesSummaryModel: slidesSummaryController.setModel,
    shouldUseBrowserAiSlides: () => shouldUseBrowserAiForSlides(panelState),
    headerSetStatus,
  });

  return {
    ...slidesRunRuntime,
    applySlidesSummaryMarkdown: slidesSummaryController.applyMarkdown,
    maybeApplyPendingSlidesSummary: slidesSummaryController.maybeApplyPending,
    refreshBrowserAiSlides: browserAiSlidesRuntime.refresh,
    slidesHydrator,
  };
}
