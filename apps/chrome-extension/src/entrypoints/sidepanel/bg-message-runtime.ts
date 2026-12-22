import { readLocalizedMessage, message as uiMessage, type LocalizedText } from "../../lib/i18n";
import type { BgToPanel, RunStart, UiState } from "../../lib/panel-contracts";
import { shouldAcceptRunForCurrentPage, shouldAcceptSlidesForCurrentPage } from "./session-policy";
import type { PanelState } from "./types";

type SlidesContextMessage = Extract<BgToPanel, { type: "slides:context" }>;
type SlidesLocalMessage = Extract<BgToPanel, { type: "slides:local" }>;
type SlidesRunMessage = Extract<BgToPanel, { type: "slides:run" }>;
type UiCacheMessage = Extract<BgToPanel, { type: "ui:cache" }>;
type SummarySnapshotPayload = Omit<Extract<BgToPanel, { type: "run:snapshot" }>, "type">;

export function createSidepanelBgMessageRuntime(options: {
  panelState: PanelState;

  applyUiState: (state: UiState) => void;
  setStatus: (text: LocalizedText) => void;
  isStreaming: () => boolean;
  setPhase: (phase: "error", opts?: { error?: PanelState["error"] }) => void;
  finishStreamingMessage: () => void;
  setSlidesBusy: (busy: boolean) => void;
  showSlideNotice: (message: LocalizedText, opts?: { allowRetry?: boolean }) => void;
  getActiveTabUrl: () => string | null;
  rememberPendingSlidesRun: (value: { runId: string; url: string | null; local?: boolean }) => void;
  startSlidesStreamForRunId: (
    runId: string,
    meta?: { url?: string | null; local?: boolean },
  ) => void;
  startSlidesSummaryStreamForRunId: (runId: string, url: string | null) => void;
  handleSlidesLocal: (msg: SlidesLocalMessage) => void;
  getSlidesContextRequestId: () => number;
  setSlidesContextPending: (value: boolean) => void;
  setSlidesTranscriptTimedText: (value: string | null) => void;
  updateSlidesTextState: () => void;
  refreshBrowserAiSlides: () => void | Promise<void>;
  updateSlideSummaryFromMarkdown: (
    markdown: string,
    opts?: {
      preserveIfEmpty?: boolean;
      source?: "slides" | "summary";
    },
  ) => void;
  renderInlineSlidesFallback: () => void;
  schedulePanelCacheSync: () => void;
  consumeUiCache: (msg: UiCacheMessage) => {
    tabId: number;
    url: string;
    cache: unknown;
    preserveChat: boolean;
  } | null;
  clearPanelCache: () => void;
  getActiveTabId: () => number | null;
  applyPanelCache: (cache: unknown, opts: { preserveChat?: boolean }) => void;
  rememberPendingSummaryRun: (run: RunStart) => void;
  rememberPendingSummarySnapshot: (payload: SummarySnapshotPayload) => void;
  attachSummaryRun: (run: RunStart) => void;
  applySummarySnapshot: (payload: SummarySnapshotPayload) => void;
  handleChatHistory: (msg: Extract<BgToPanel, { type: "chat:history" }>) => void;
  handleAgentChunk: (msg: Extract<BgToPanel, { type: "agent:chunk" }>) => void;
  handleAgentResponse: (msg: Extract<BgToPanel, { type: "agent:response" }>) => void;
}) {
  function handleRunError(message: LocalizedText) {
    const detail = typeof message === "string" ? message.trim() : message;
    options.setStatus(
      typeof detail !== "string"
        ? detail
        : detail
          ? uiMessage("error.message", { error: detail })
          : uiMessage("something.went.wrong.alternate"),
    );
    options.setPhase("error", { error: detail });
    if (options.panelState.chat.streaming) {
      options.finishStreamingMessage();
    }
  }

  function handleSlidesRun(slidesRun: SlidesRunMessage) {
    if (!slidesRun.ok) {
      options.setSlidesBusy(false);
      const detail = readLocalizedMessage(slidesRun.localized) ?? slidesRun.error;
      if (detail) {
        options.showSlideNotice(detail, { allowRetry: true });
      }
      return;
    }
    if (!slidesRun.runId) return;
    const targetUrl = slidesRun.url ?? null;
    if (
      !shouldAcceptSlidesForCurrentPage({
        targetUrl,
        activeTabUrl: options.getActiveTabUrl(),
        currentSourceUrl: options.panelState.currentSource?.url ?? null,
      })
    ) {
      options.rememberPendingSlidesRun({
        runId: slidesRun.runId,
        url: targetUrl,
        local: Boolean(slidesRun.local),
      });
      return;
    }
    options.startSlidesStreamForRunId(slidesRun.runId, {
      url: targetUrl,
      local: Boolean(slidesRun.local),
    });
    if (!slidesRun.local) {
      options.startSlidesSummaryStreamForRunId(slidesRun.runId, targetUrl);
    }
  }

  function handleSlidesContext(slidesContext: SlidesContextMessage) {
    if (!options.panelState.slides) return;
    const expectedId = `slides-${options.getSlidesContextRequestId()}`;
    if (slidesContext.requestId !== expectedId) return;
    options.setSlidesContextPending(false);
    options.setSlidesTranscriptTimedText(
      slidesContext.ok ? (slidesContext.transcriptTimedText ?? null) : null,
    );
    options.updateSlidesTextState();
    const slidesSummary = options.panelState.slidesSummary;
    const useSlides = slidesSummary.complete && slidesSummary.markdown.trim().length > 0;
    const summarySource = useSlides ? slidesSummary.markdown : options.panelState.summaryMarkdown;
    if (summarySource) {
      options.updateSlideSummaryFromMarkdown(summarySource, {
        preserveIfEmpty: false,
        source: useSlides ? "slides" : "summary",
      });
      options.renderInlineSlidesFallback();
    }
    if (!slidesContext.ok) return;
    options.schedulePanelCacheSync();
    void options.refreshBrowserAiSlides();
  }

  function acceptsRun(run: RunStart) {
    return shouldAcceptRunForCurrentPage({
      runUrl: run.url,
      activeTabUrl: options.getActiveTabUrl(),
      currentSourceUrl: options.panelState.currentSource?.url ?? null,
    });
  }

  function handle(msg: BgToPanel) {
    switch (msg.type) {
      case "ui:state":
        options.panelState.ui = msg.state;
        options.applyUiState(msg.state);
        return;
      case "ui:status":
        if (!options.isStreaming())
          options.setStatus(readLocalizedMessage(msg.localized) ?? msg.status);
        return;
      case "run:error":
        handleRunError(readLocalizedMessage(msg.localized) ?? msg.message);
        return;
      case "slides:run":
        handleSlidesRun(msg);
        return;
      case "slides:local":
        options.handleSlidesLocal(msg);
        return;
      case "slides:context":
        handleSlidesContext(msg);
        return;
      case "ui:cache": {
        const result = options.consumeUiCache(msg);
        if (
          !result ||
          options.getActiveTabId() !== result.tabId ||
          options.getActiveTabUrl() !== result.url ||
          !result.cache
        )
          return;
        options.applyPanelCache(result.cache, { preserveChat: result.preserveChat });
        return;
      }
      case "ui:cache-cleared":
        options.clearPanelCache();
        return;
      case "run:start":
        if (acceptsRun(msg.run)) options.attachSummaryRun(msg.run);
        else options.rememberPendingSummaryRun(msg.run);
        return;
      case "run:snapshot": {
        const snapshot = { run: msg.run, markdown: msg.markdown, browserAi: msg.browserAi };
        if (acceptsRun(msg.run)) options.applySummarySnapshot(snapshot);
        else options.rememberPendingSummarySnapshot(snapshot);
        return;
      }
      case "chat:history":
        options.handleChatHistory(msg);
        return;
      case "agent:chunk":
        options.handleAgentChunk(msg);
        return;
      case "agent:response":
        options.handleAgentResponse(msg);
        return;
    }
  }
  return { handle };
}
