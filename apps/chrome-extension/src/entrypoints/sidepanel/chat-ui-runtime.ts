export function createChatUiRuntime({
  mainEl,
  chatJumpBtn,
  chatInputEl,
  chatDockEl,
  chatContainerEl,
  renderEl,
  getChatEnabled,
  getActiveTabId,
  getSummaryMarkdown,
  clearMetrics,
  clearQueuedMessages,
  clearHistory,
  persistHistory,
  restoreHistory,
  resetChatController,
  resetChatSession,
}: {
  mainEl: HTMLElement;
  chatJumpBtn: HTMLButtonElement;
  chatInputEl: HTMLTextAreaElement;
  chatDockEl: HTMLElement;
  chatContainerEl: HTMLElement;
  renderEl: HTMLElement;
  getChatEnabled: () => boolean;
  getActiveTabId: () => number | null;
  getSummaryMarkdown: () => string | null;
  clearMetrics: () => void;
  clearQueuedMessages: () => void;
  clearHistory: (tabId: number | null) => Promise<void>;
  persistHistory: (tabId: number | null, chatEnabled: boolean) => Promise<void>;
  restoreHistory: (tabId: number | null, summaryMarkdown?: string | null) => Promise<void>;
  resetChatController: () => void;
  resetChatSession: () => void;
}) {
  let autoScrollLocked = true;

  const isNearBottom = () => {
    const distance = mainEl.scrollHeight - mainEl.scrollTop - mainEl.clientHeight;
    return distance < 32;
  };

  const updateAutoScrollLock = () => {
    autoScrollLocked = isNearBottom();
    chatJumpBtn.classList.toggle("isVisible", !autoScrollLocked);
  };

  const scrollToBottom = (force = false) => {
    if (force) autoScrollLocked = true;
    if (!force && !autoScrollLocked) return;
    mainEl.scrollTop = mainEl.scrollHeight;
    chatJumpBtn.classList.remove("isVisible");
  };

  const updateChatDockHeight = () => {
    const height = chatDockEl.getBoundingClientRect().height;
    document.documentElement.style.setProperty("--chat-dock-height", `${height}px`);
  };

  const resetChatState = () => {
    resetChatController();
    clearQueuedMessages();
    chatJumpBtn.classList.remove("isVisible");
    resetChatSession();
  };

  const applyChatEnabled = () => {
    const chatEnabled = getChatEnabled();
    chatContainerEl.toggleAttribute("hidden", !chatEnabled);
    chatDockEl.toggleAttribute("hidden", !chatEnabled);
    if (!chatEnabled) {
      clearMetrics();
      resetChatState();
    } else {
      renderEl.classList.remove("hidden");
    }
  };

  mainEl.addEventListener("scroll", updateAutoScrollLock, { passive: true });
  updateAutoScrollLock();

  chatJumpBtn.addEventListener("click", () => {
    scrollToBottom(true);
    chatInputEl.focus();
  });

  updateChatDockHeight();
  if (globalThis.ResizeObserver) {
    new ResizeObserver(updateChatDockHeight).observe(chatDockEl);
  }

  return {
    applyChatEnabled,
    clearChatHistoryForActiveTab: () => clearHistory(getActiveTabId()),
    persistChatHistory: () => persistHistory(getActiveTabId(), getChatEnabled()),
    resetChatState,
    restoreChatHistory: () => restoreHistory(getActiveTabId(), getSummaryMarkdown()),
    scrollToBottom,
  };
}
