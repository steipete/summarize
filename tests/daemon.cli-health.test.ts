import { afterEach, describe, expect, it, vi } from "vitest";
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
  afterEach(() => {
    vi.useRealTimers();
  });

  it("lets a slow daemon finish both startup checks", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1800));
      return new Response("ok");
    });
    const health = waitForHealth({ fetchImpl, port: 8787, timeoutMs: 5000 });
    await vi.advanceTimersByTimeAsync(1800);
    await health;
    const auth = checkAuthWithRetries(fetchImpl, 8787, "token");
    await vi.advanceTimersByTimeAsync(1800);
    await expect(auth).resolves.toBe("ok");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not wait for unused response bodies or confuse rejection with a timeout", async () => {
    const cancel = vi.fn();
    const fetchImpl = vi.fn<typeof fetch>(
      async () => new Response(new ReadableStream({ cancel }), { status: 401 }),
    );
    await expect(checkAuth({ fetchImpl, port: 8787, token: "token" })).resolves.toBe("rejected");
    expect(cancel).toHaveBeenCalledOnce();
  });
  it("stops a health probe that accepts the connection and sends nothing", async () => {
    const fetchImpl = vi.fn(hangUntilAbort) as unknown as typeof fetch;

    await expect(waitForHealth({ fetchImpl, port: 8787, timeoutMs: 40 })).rejects.toThrow(
      "Daemon not reachable at http://127.0.0.1:8787/health",
    );
  }, 1500);

  it("stops an auth probe that accepts the connection and sends nothing", async () => {
    const fetchImpl = vi.fn(hangUntilAbort) as unknown as typeof fetch;

    await expect(checkAuth({ fetchImpl, token: "token", port: 8787, timeoutMs: 40 })).resolves.toBe(
      "timeout",
    );
  }, 1500);

  it("keeps an explicit rejection through later stalls unless another attempt succeeds", async () => {
    vi.useFakeTimers();
    for (const recover of [false, true]) {
      const fetchImpl = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(new Response(null, { status: 401 }))
        .mockImplementationOnce(() => new Promise(() => {}))
        .mockImplementation(() =>
          recover ? Promise.resolve(new Response()) : new Promise(() => {}),
        );
      const auth = checkAuthWithRetries(fetchImpl, 8787, "token", 40);
      await vi.runAllTimersAsync();
      await expect(auth).resolves.toBe(recover ? "ok" : "rejected");
    }
  });

  it("keeps a timeout when later attempts are inconclusive", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockImplementation(async () => new Response(null, { status: 503 }));
    const auth = checkAuthWithRetries(fetchImpl, 8787, "token", 40);
    await vi.runAllTimersAsync();
    await expect(auth).resolves.toBe("timeout");
  });

  it("stops auth retries when every ping stays silent", async () => {
    const fetchImpl = vi.fn(hangUntilAbort) as unknown as typeof fetch;

    vi.useFakeTimers();
    const auth = checkAuthWithRetries(fetchImpl, 8787, "token", 40);
    await vi.runAllTimersAsync();
    await expect(auth).resolves.toBe("timeout");
    expect(fetchImpl).toHaveBeenCalledTimes(5);
  });

  it("returns when the daemon answers", async () => {
    const fetchImpl = vi.fn(
      async () => new Response("ok", { status: 200 }),
    ) as unknown as typeof fetch;

    await expect(
      waitForHealth({ fetchImpl, port: 8787, timeoutMs: 1000 }),
    ).resolves.toBeUndefined();
    await expect(
      checkAuth({ fetchImpl, token: "token", port: 8787, timeoutMs: 1000 }),
    ).resolves.toBe("ok");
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
