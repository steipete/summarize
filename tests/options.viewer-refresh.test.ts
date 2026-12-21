// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import {
  createViewerRefresh,
  readViewerLimit,
} from "../apps/chrome-extension/src/entrypoints/options/viewer-refresh.js";

describe("options viewer refresh", () => {
  it("coalesces pending refreshes and ignores hidden tabs", async () => {
    const request = Promise.withResolvers<void>();
    const load = vi.fn(async (_auto: boolean) => {}).mockReturnValueOnce(request.promise);
    const refreshBtn = document.createElement("button");
    const autoEl = document.createElement("input");
    let active = true;
    const viewer = createViewerRefresh({ refreshBtn, autoEl }, () => active, load);
    const first = viewer.refresh();
    refreshBtn.click();
    viewer.handleTokenChanged();
    expect(load.mock.calls).toEqual([[false]]);
    request.resolve();
    await first;
    expect(load.mock.calls).toEqual([[false], [true]]);
    active = false;
    viewer.handleTokenChanged();
    await viewer.refresh();
    expect(load).toHaveBeenCalledTimes(2);
    active = true;
    viewer.handleTabActivated();
    expect(load.mock.calls).toEqual([[false], [true], [false]]);
  });

  it("starts one two-second timer and clears it when leaving the tab", async () => {
    vi.useFakeTimers();
    try {
      const load = vi.fn(async () => {});
      const autoEl = Object.assign(document.createElement("input"), { checked: true });
      const viewer = createViewerRefresh(
        { refreshBtn: document.createElement("button"), autoEl },
        () => true,
        load,
      );
      viewer.handleTabActivated();
      viewer.startAuto();
      await vi.advanceTimersByTimeAsync(2000);
      expect(load.mock.calls).toEqual([[false], [true]]);
      viewer.handleTabDeactivated();
      await vi.advanceTimersByTimeAsync(4000);
      expect(load).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["invalid", 80],
    ["0", 10],
    ["11.6", 12],
    ["201", 200],
  ] as const)("normalizes %s in both the field and request", (value, expected) => {
    const input = Object.assign(document.createElement("input"), { value });
    expect(readViewerLimit(input, 10, 200, 80)).toBe(expected);
    expect(input.value).toBe(String(expected));
  });
});
