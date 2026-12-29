type SummaryStreamChunk = {
  streamed: string;
  prevStreamed: string;
  appended: string;
};

export type SummaryStreamHandler = {
  /**
   * Set when the handler writes each chunk to its final destination. Leave it unset when a client
   * merges the chunks again, as daemon clients do: they can mistake a short delta for resent text.
   */
  acceptsRawDeltas?: boolean;
  onChunk: (chunk: SummaryStreamChunk) => boolean | Promise<boolean>;
  onDone?: ((finalText: string) => boolean | Promise<boolean>) | null;
  onReset: () => void | Promise<void>;
};
