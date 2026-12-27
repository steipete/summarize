import { describe, expect, it, vi } from "vitest";
import { checkAuth, checkAuthWithRetries, waitForHealth } from "../src/daemon/cli-health.js";

function hangUntilAbort(_url: string, init?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    const signal = init?.signal;
    if (!signal) return;
    const fail = () => reject(new DOMException("The operation was aborted", "AbortError"));
    if (signal.aborted) {
      fail();
      return;
    }
    signal.addEventListener("abort", fail, { once: true });
  });
}

describe("daemon health probes", () => {
  it("stops a health probe that accepts the connection and sends nothing", async () => {
    const fetchImpl = vi.fn(hangUntilAbort) as unknown as typeof fetch;

    await expect(waitForHealth({ fetchImpl, port: 8787, timeoutMs: 40 })).rejects.toThrow(
      "Daemon not reachable at http://127.0.0.1:8787/health",
    );
  }, 1500);

  it("stops an auth probe that accepts the connection and sends nothing", async () => {
    const fetchImpl = vi.fn(hangUntilAbort) as unknown as typeof fetch;

    await expect(checkAuth({ fetchImpl, token: "token", port: 8787, timeoutMs: 40 })).resolves.toBe(
      false,
    );
  }, 1500);

  it("stops auth retries when every ping stays silent", async () => {
    const fetchImpl = vi.fn(hangUntilAbort) as unknown as typeof fetch;

    await expect(checkAuthWithRetries(fetchImpl, 8787, "token", 40)).resolves.toBe(false);
  }, 8000);

  it("returns when the daemon answers", async () => {
    const fetchImpl = vi.fn(
      async () => new Response("ok", { status: 200 }),
    ) as unknown as typeof fetch;

    await expect(
      waitForHealth({ fetchImpl, port: 8787, timeoutMs: 1000 }),
    ).resolves.toBeUndefined();
    await expect(
      checkAuth({ fetchImpl, token: "token", port: 8787, timeoutMs: 1000 }),
    ).resolves.toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("cancels a failed health body before the next probe", async () => {
    const cancel = vi.fn(async () => undefined);
    const fetchImpl = vi.fn(async () => {
      return { ok: false, body: { cancel } } as unknown as Response;
    }) as unknown as typeof fetch;

    await expect(waitForHealth({ fetchImpl, port: 8787, timeoutMs: 30 })).rejects.toThrow(
      "Daemon not reachable at http://127.0.0.1:8787/health",
    );
    expect(cancel).toHaveBeenCalled();
  });
});
