import type { ChatMessage } from "./types";

export type ChatHistoryLimits = {
  maxMessages: number;
  maxChars: number;
};

export type ChatContextUsage = {
  totalChars: number;
  percent: number;
  totalMessages: number;
};

export function chatMessageText(message: ChatMessage): string {
  if (message.role !== "user" && message.role !== "assistant" && message.role !== "toolResult") {
    return "";
  }
  const { content } = message;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
}

export function compactChatHistory(
  messages: ChatMessage[],
  limits: ChatHistoryLimits,
): ChatMessage[] {
  const trimmed: ChatMessage[] = [];
  let totalChars = 0;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    const len = chatMessageText(msg).length;
    if (msg.role === "user" && len === 0) continue;
    if (trimmed.length >= limits.maxMessages) break;
    if (trimmed.length > 0 && totalChars + len > limits.maxChars) break;
    trimmed.push(msg);
    totalChars += len;
  }
  return trimmed.reverse();
}

export function computeChatContextUsage(
  messages: ChatMessage[],
  limits: ChatHistoryLimits,
): ChatContextUsage {
  const totalChars = messages.reduce((sum, msg) => sum + chatMessageText(msg).length, 0);
  const percent = Math.min(100, Math.round((totalChars / limits.maxChars) * 100));
  return { totalChars, percent, totalMessages: messages.length };
}

export function hasUserChatMessage(messages: ChatMessage[]): boolean {
  return messages.some((msg) => msg.role === "user" && chatMessageText(msg).length > 0);
}

export function buildChatRequestMessages(messages: ChatMessage[]) {
  return messages
    .filter((msg) => msg.role === "toolResult" || chatMessageText(msg).length > 0)
    .map(({ id: _id, timestamp: _timestamp, ...rest }) => rest);
}
