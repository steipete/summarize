import type { AgentMessage as Message } from "@steipete/summarize-core/runtime";
import { normalizePanelUrl } from "../../lib/panel-url";
import { compactChatHistory, type ChatHistoryLimits } from "./chat-state";
import type { ChatMessage } from "./types";

function getChatHistoryKey(tabId: number, url?: string | null) {
  if (url) {
    try {
      const normalized = normalizePanelUrl(url);
      return `chat:tab:${tabId}:${normalized}`;
    } catch {
      // fall through
    }
  }
  return `chat:tab:${tabId}`;
}

export function buildEmptyUsage() {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

function normalizeNumbers<Field extends string>(
  defaults: Record<Field, number>,
  raw: unknown,
): Record<Field, number> {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const normalized: Record<Field, number> = { ...source, ...defaults };
  for (const field in defaults) {
    const value = source[field];
    if (typeof value === "number" && Number.isFinite(value)) normalized[field] = value;
  }
  return normalized;
}

function normalizeStoredUsage(raw: unknown) {
  const { cost, ...counts } = buildEmptyUsage();
  return {
    ...normalizeNumbers(counts, raw),
    cost: normalizeNumbers(
      cost,
      raw && typeof raw === "object" ? (raw as Record<string, unknown>).cost : null,
    ),
  };
}

export function normalizeStoredMessage(raw: Record<string, unknown>): ChatMessage | null {
  const role = raw.role;
  const timestamp = typeof raw.timestamp === "number" ? raw.timestamp : Date.now();
  const id = typeof raw.id === "string" ? raw.id : crypto.randomUUID();

  if (role === "user") {
    const content = raw.content;
    if (typeof content !== "string" && !Array.isArray(content)) return null;
    return { ...(raw as Message), role: "user", content, timestamp, id };
  }

  const content = Array.isArray(raw.content)
    ? raw.content
    : typeof raw.content === "string"
      ? [{ type: "text", text: raw.content }]
      : [];
  if (role === "assistant") {
    return {
      ...(raw as Message),
      role: "assistant",
      content,
      api: typeof raw.api === "string" ? raw.api : "openai-completions",
      provider: typeof raw.provider === "string" ? raw.provider : "openai",
      model: typeof raw.model === "string" ? raw.model : "unknown",
      usage: normalizeStoredUsage(raw.usage),
      stopReason:
        (["stop", "length", "toolUse", "error", "aborted"] as const).find(
          (reason) => reason === raw.stopReason,
        ) ?? "stop",
      timestamp,
      id,
    };
  }

  if (role === "toolResult") {
    return {
      ...(raw as Message),
      role: "toolResult",
      content,
      toolCallId: typeof raw.toolCallId === "string" ? raw.toolCallId : crypto.randomUUID(),
      toolName: typeof raw.toolName === "string" ? raw.toolName : "tool",
      isError: Boolean(raw.isError),
      timestamp,
      id,
    };
  }

  return null;
}

export function normalizeChatHistory(messages: unknown[]): ChatMessage[] {
  return messages.flatMap((message) => {
    if (!message || typeof message !== "object") return [];
    const parsed = normalizeStoredMessage(message as Record<string, unknown>);
    return parsed ? [parsed] : [];
  });
}

export function createChatHistoryStore({
  chatLimits,
  getStorage = () => chrome.storage?.session,
}: {
  chatLimits: ChatHistoryLimits;
  getStorage?: () => chrome.storage.StorageArea | undefined;
}) {
  const cache = new Map<string, ChatMessage[]>();

  async function clear(tabId: number | null, url?: string | null) {
    if (!tabId) return;
    const key = getChatHistoryKey(tabId, url);
    cache.delete(key);
    const store = getStorage();
    if (!store) return;
    try {
      await store.remove(key);
    } catch {
      // The in-memory history is already cleared if session storage is unavailable.
    }
  }

  async function load(tabId: number, url?: string | null): Promise<ChatMessage[] | null> {
    const key = getChatHistoryKey(tabId, url);
    const cached = cache.get(key);
    if (cached) return cached;
    const store = getStorage();
    if (!store) return null;
    try {
      const res = await store.get(key);
      const raw = res?.[key];
      if (!Array.isArray(raw)) return null;
      const parsed = normalizeChatHistory(raw);
      if (!parsed.length) return null;
      cache.set(key, parsed);
      return parsed;
    } catch {
      return null;
    }
  }

  async function persist(
    tabId: number | null,
    messages: ChatMessage[],
    chatEnabled: boolean,
    url?: string | null,
  ) {
    if (!chatEnabled || !tabId) return messages;
    const key = getChatHistoryKey(tabId, url);
    const compacted = compactChatHistory(messages, chatLimits);
    cache.set(key, compacted);
    const store = getStorage();
    if (!store) return compacted;
    try {
      await store.set({ [key]: compacted });
    } catch {
      // Retain the in-memory copy when session storage is full or unavailable.
    }
    return compacted;
  }

  return {
    clear,
    load,
    persist,
  };
}
