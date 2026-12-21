import { describe, expect, it } from "vitest";
import {
  createDaemonStatusTracker,
  isTransientDaemonState,
} from "../apps/chrome-extension/src/lib/daemon-status.js";

describe("chrome/daemon-status", () => {
  it("only masks transient failures after a successful probe and never extends the grace window", () => {
    const tracker = createDaemonStatusTracker({ transientGraceMs: 5_000 });
    const timeout = { ok: false, authed: false, error: "Timed out" };
    const ready = { ok: true, authed: true };
    expect(tracker.resolve(timeout, { now: 0, keepReady: true })).toEqual(timeout);
    expect(tracker.resolve(ready, { now: 0 })).toEqual(ready);
    expect(tracker.resolve(timeout, { now: 5_000 })).toEqual(ready);
    expect(tracker.resolve(timeout, { now: 5_001 })).toEqual(timeout);
    expect(tracker.resolve(timeout, { now: 6_000, keepReady: true })).toEqual(ready);
    expect(tracker.resolve(timeout, { now: 6_001 })).toEqual(timeout);
    tracker.markReady(6_002);
    expect(tracker.resolve(timeout, { now: 7_000 })).toEqual(ready);
  });

  it("surfaces non-transient auth failures immediately", () => {
    const tracker = createDaemonStatusTracker({ transientGraceMs: 60_000 });

    tracker.resolve({ ok: true, authed: true }, { now: 1_000 });

    expect(
      tracker.resolve({ ok: true, authed: false, error: "401 Unauthorized" }, { now: 2_000 }),
    ).toEqual({ ok: true, authed: false, error: "401 Unauthorized" });
  });

  it("detects transient daemon probe failures", () => {
    expect(isTransientDaemonState({ ok: false, authed: false, error: "Timed out" })).toBe(true);
    expect(
      isTransientDaemonState({
        ok: false,
        authed: false,
        error: "Failed to fetch (daemon unreachable or blocked by Chrome)",
      }),
    ).toBe(true);
    expect(isTransientDaemonState({ ok: true, authed: false, error: "401 Unauthorized" })).toBe(
      false,
    );
  });
});
