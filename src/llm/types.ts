export type LlmTokenUsage = {
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  reportedCostUsd?: number;
  /** Included in promptTokens. One-hour writes are a subset of writes. */
  cache?: { read: number; write: number; write1h: number };
};
