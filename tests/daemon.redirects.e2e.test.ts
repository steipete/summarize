import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createFakeCodex, startTestDaemon } from "./helpers/daemon.js";

describe("daemon redirect e2e", () => {
  it("summarizes with the final redirect URL in the prompt", async () => {
    const home = mkdtempSync(join(tmpdir(), "summarize-daemon-redirects-"));
    const token = "test-token-1234567890";
    const codexPath = createFakeCodex(home);

    const fetchImpl = async () => {
      const html = "<!doctype html><html><head><title>Ok</title></head><body>Hello</body></html>";
      const response = new Response(html, {
        status: 200,
        headers: { "content-type": "text/html" },
      });
      Object.defineProperty(response, "url", {
        value: "https://summarize.sh/",
        configurable: true,
      });
      return response;
    };

    let activeSessionId: string | null = null;
    let resolveChunk: ((value: string) => void) | null = null;
    let rejectChunk: ((error: Error) => void) | null = null;
    const pendingChunks = new Map<string, string>();
    const pendingErrors = new Map<string, string>();
    let settled = false;
    const chunkPromise = new Promise<string>((resolve, reject) => {
      resolveChunk = resolve;
      rejectChunk = reject;
    });
    const settleChunk = (fn: () => void) => {
      if (settled) return;
      settled = true;
      fn();
    };
    const timeoutId = setTimeout(() => {
      settleChunk(() => {
        rejectChunk?.(new Error("Timed out waiting for daemon chunk event"));
      });
    }, 20_000);

    const { port, stop } = await startTestDaemon({
      env: {
        HOME: home,
        SUMMARIZE_MODEL: "cli/codex",
        SUMMARIZE_CLI_CODEX: codexPath,
      },
      fetchImpl: fetchImpl as typeof fetch,
      token,
      onSessionEvent: (event, sessionId) => {
        if (event.event === "error") {
          pendingErrors.set(sessionId, event.data.message);
          if (activeSessionId && sessionId === activeSessionId) {
            clearTimeout(timeoutId);
            settleChunk(() => rejectChunk?.(new Error(event.data.message)));
          }
          return;
        }
        if (event.event !== "chunk") return;
        pendingChunks.set(sessionId, event.data.text);
        if (activeSessionId && sessionId === activeSessionId) {
          clearTimeout(timeoutId);
          settleChunk(() => resolveChunk?.(event.data.text));
        }
      },
    });

    try {
      const runRes = await fetch(`http://127.0.0.1:${port}/v1/summarize`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          url: "https://8.8.8.8/abc",
          title: null,
          model: "cli/codex",
          length: "short",
          language: "auto",
          mode: "url",
        }),
      });
      const runJson = (await runRes.json()) as { ok: boolean; id?: string };
      expect(runRes.ok).toBe(true);
      expect(runJson.ok).toBe(true);
      expect(runJson.id).toBeTruthy();

      activeSessionId = runJson.id ?? null;
      if (activeSessionId) {
        const pendingError = pendingErrors.get(activeSessionId);
        if (pendingError) {
          throw new Error(pendingError);
        }
        const pendingChunk = pendingChunks.get(activeSessionId);
        if (pendingChunk) {
          clearTimeout(timeoutId);
          settleChunk(() => resolveChunk?.(pendingChunk));
        }
      }

      const summary = await chunkPromise;
      expect(summary).toContain("https://summarize.sh/");
      expect(summary).not.toContain("https://8.8.8.8/abc");
    } finally {
      clearTimeout(timeoutId);
      await stop();
    }
  }, 30_000);
});
