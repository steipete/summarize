import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import {
  daemonHealth,
  daemonPing,
} from "../apps/chrome-extension/src/entrypoints/background/daemon-client.js";

describe("chrome daemon client", () => {
  beforeEach(() => {
    vi.stubGlobal("__SUMMARIZE_E2E_HTTP_TRANSPORT__", true);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("bounds both status attempts even when the transport ignores cancellation", async () => {
    vi.useFakeTimers();
    const stalled = vi.fn<typeof fetch>(() => new Promise(() => {}));
    vi.stubGlobal("fetch", stalled);
    const checks = Promise.all([daemonHealth(), daemonPing("token")]);
    await vi.advanceTimersByTimeAsync(10400);
    for (const check of await checks) {
      expect(check.ok).toBe(false);
      expect(check.error).toMatch(/timed out|timeout/i);
    }
    expect(stalled).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears request timeouts when daemon fetch attempts reject", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );

    const health = daemonHealth();
    await vi.advanceTimersByTimeAsync(400);

    await expect(health).resolves.toMatchObject({ ok: false });
    expect(vi.getTimerCount()).toBe(0);
  });
});
