import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { startTestDaemon } from "./helpers/daemon.js";

const PUBLIC_TEST_URL = "http://93.184.216.34/article";

async function startLimitedDaemon(extractOnly: boolean) {
  const home = mkdtempSync(join(tmpdir(), "summarize-daemon-limits-"));
  const token = "test-token-limits-123";
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<Response>();
  const fetchImpl = vi.fn(() => {
    started.resolve();
    return response.promise;
  });
  const { port, stop } = await startTestDaemon({
    env: { HOME: home, SUMMARIZE_DAEMON_MAX_ACTIVE_SUMMARIES: "1" },
    token,
    fetchImpl,
  });
  const body = extractOnly
    ? { url: PUBLIC_TEST_URL, mode: "url", extractOnly }
    : { url: PUBLIC_TEST_URL, mode: "url", text: "", title: "Article", length: "medium" };
  const request = () =>
    fetch(`http://127.0.0.1:${port}/v1/summarize`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const finish = () =>
    response.resolve(
      new Response("<!doctype html><html><body><article>Hello</article></body></html>", {
        headers: { "content-type": "text/html" },
      }),
    );
  return { request, started: started.promise, fetchImpl, finish, stop };
}

describe("daemon summarize limits", () => {
  it("rejects concurrent summarize requests over the active limit", async () => {
    const daemon = await startLimitedDaemon(true);
    try {
      const first = daemon.request();
      await daemon.started;
      const second = await daemon.request();
      const secondJson = (await second.json()) as { error?: string };

      expect(second.status).toBe(429);
      expect(secondJson.error).toMatch(/too many active summarize requests/i);

      daemon.finish();
      const firstRes = await first;
      expect(firstRes.status).toBe(200);
      expect(daemon.fetchImpl).toHaveBeenCalledTimes(1);
    } finally {
      daemon.finish();
      await daemon.stop();
    }
  });

  it("coalesces duplicate active summarize requests before enforcing the active limit", async () => {
    const daemon = await startLimitedDaemon(false);
    try {
      const first = await daemon.request();
      const firstJson = (await first.json()) as { id?: string };
      expect(first.status).toBe(200);
      expect(firstJson.id).toBeTruthy();
      await daemon.started;
      const second = await daemon.request();
      const secondJson = (await second.json()) as { id?: string; coalesced?: boolean };

      expect(second.status).toBe(200);
      expect(secondJson).toMatchObject({ id: firstJson.id, coalesced: true });
      expect(daemon.fetchImpl).toHaveBeenCalledTimes(1);
    } finally {
      daemon.finish();
      await daemon.stop();
    }
  });
});
