type DownloadOptions = {
  idleMs: number;
  includeErrorBody?: boolean;
  signal?: AbortSignal | null;
  timeoutError?: (phase: "response" | "chunk") => Error;
  checkBytes?: (response: Response, received: number) => void;
};

export async function fetchDownload(
  start: (signal: AbortSignal) => Promise<Response>,
  { idleMs, signal: caller, timeoutError, checkBytes, includeErrorBody }: DownloadOptions,
): Promise<Response> {
  const request = new AbortController();
  const signal = caller ? AbortSignal.any([caller, request.signal]) : request.signal;

  async function wait<T>(phase: "response" | "chunk", work: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    const timer = setTimeout(() => {
      request.abort(
        timeoutError?.(phase) ??
          new DOMException("Download aborted after inactivity", "TimeoutError"),
      );
    }, idleMs);
    let onAbort: (() => void) | undefined;
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    try {
      return await Promise.race([
        aborted,
        Promise.resolve().then(() => {
          signal.throwIfAborted();
          return work();
        }),
      ]);
    } finally {
      clearTimeout(timer);
      if (onAbort) signal.removeEventListener("abort", onAbort);
    }
  }

  const response = await wait("response", async () => {
    const result = await start(signal);
    if (signal.aborted) {
      void result.body?.cancel(signal.reason).catch(() => {});
      throw signal.reason;
    }
    return result;
  });
  const source = response.body;
  if (!source || (!response.ok && !includeErrorBody)) return response;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let received = 0;
  let cancelled = false;
  const cancel = (reason: unknown) => {
    if (cancelled) return;
    cancelled = true;
    // A stalled transport may never acknowledge cancellation.
    void (reader ? reader.cancel(reason) : source.cancel(reason)).catch(() => {});
    reader?.releaseLock();
    request.abort(reason);
  };
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const input = (reader ??= source.getReader());
          const result = await wait("chunk", async () => {
            // Empty chunks are not progress. Keep the same timer until bytes or EOF.
            for (;;) {
              const next = await input.read();
              if (next.done || next.value?.byteLength) return next;
            }
          });
          if (result.done) {
            input.releaseLock();
            controller.close();
            return;
          }
          received += result.value.byteLength;
          checkBytes?.(response, received);
          controller.enqueue(result.value);
        } catch (error) {
          cancel(error);
          controller.error(error);
        }
      },
      cancel,
    },
    { highWaterMark: 0 },
  );
  // ResponseInit drops the final URL that MediaBunny uses for relative playlist entries.
  return Object.defineProperties(new Response(body, response), {
    url: { value: response.url, configurable: true },
    redirected: { value: response.redirected, configurable: true },
    type: { value: response.type, configurable: true },
  });
}
