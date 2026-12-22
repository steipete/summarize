import type http from "node:http";
import { encodeSseEvent } from "@steipete/summarize-core/runtime";
import type { BufferedSseChannel } from "./server-event-channel.js";

export function attachBufferedSseSession({
  res,
  cors,
  channel: { buffer, clients, done },
  afterReplay,
}: {
  res: http.ServerResponse;
  cors: Record<string, string>;
  channel: BufferedSseChannel;
  afterReplay?: (() => void) | null;
}) {
  res.writeHead(200, {
    ...cors,
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
  });
  clients.add(res);

  for (const entry of buffer) {
    res.write(encodeSseEvent(entry.event));
  }
  afterReplay?.();

  if (done) {
    res.end();
    clients.delete(res);
    return;
  }

  const keepalive = setInterval(() => {
    // i18n-ignore: SSE comment frame, never displayed as interface text.
    res.write(`: keepalive ${Date.now()}\n\n`);
  }, 15_000);
  keepalive.unref();

  res.on("close", () => {
    clearInterval(keepalive);
    clients.delete(res);
  });
}
