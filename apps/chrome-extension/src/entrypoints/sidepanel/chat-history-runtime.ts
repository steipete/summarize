import { normalizeChatHistory, type createChatHistoryStore } from "./chat-history-store";
import { compactChatHistory, type ChatHistoryLimits } from "./chat-state";
import type { ChatMessage } from "./types";

export function createChatHistoryRuntime({
  chatController,
  chatHistoryStore,
  chatLimits,
  requestChatHistory,
  getActiveUrl,
}: {
  chatController: {
    getMessages: () => ChatMessage[];
    setMessages: (messages: ChatMessage[], opts?: { scroll?: boolean }) => void;
  };
  chatHistoryStore: ReturnType<typeof createChatHistoryStore>;
  chatLimits: ChatHistoryLimits;
  requestChatHistory: (
    summary?: string | null,
  ) => Promise<{ ok: boolean; messages?: unknown[]; error?: string }>;
  getActiveUrl: () => string | null;
}) {
  let loadId = 0;

  return {
    clear(tabId: number | null) {
      return chatHistoryStore.clear(tabId, getActiveUrl());
    },
    async persist(tabId: number | null, chatEnabled: boolean) {
      if (!chatEnabled || !tabId) return;
      const messages = chatController.getMessages();
      const compacted = compactChatHistory(messages, chatLimits);
      if (compacted.length !== messages.length) {
        chatController.setMessages(compacted, { scroll: false });
      }
      await chatHistoryStore.persist(tabId, compacted, chatEnabled, getActiveUrl());
    },
    async restore(tabId: number | null, summaryMarkdown?: string | null) {
      if (!tabId) return;
      loadId += 1;
      const currentLoadId = loadId;
      const history = await chatHistoryStore.load(tabId, getActiveUrl());
      if (currentLoadId !== loadId) return;
      if (history?.length) {
        const compacted = compactChatHistory(history, chatLimits);
        chatController.setMessages(compacted, { scroll: false });
        return;
      }

      try {
        const response = await requestChatHistory(summaryMarkdown);
        if (currentLoadId !== loadId || !response.ok || !Array.isArray(response.messages)) {
          return;
        }
        const parsed = normalizeChatHistory(response.messages);
        if (!parsed.length) return;
        const compacted = await chatHistoryStore.persist(tabId, parsed, true, getActiveUrl());
        chatController.setMessages(compacted, { scroll: false });
      } catch {
        // A failed history request leaves the current messages in place.
      }
    },
  };
}
