// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import extract from "../apps/chrome-extension/src/entrypoints/extract.content";

vi.mock("wxt/utils/define-content-script", () => ({
  defineContentScript: (script: unknown) => script,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  Reflect.deleteProperty(globalThis, "__summarize_extract_installed__");
});

it("reports current and requested frames and restores the initial playback position", async () => {
  const addListener = vi.fn();
  vi.stubGlobal("chrome", { runtime: { onMessage: { addListener } } });
  const video = document.createElement("video");
  document.body.append(video);
  let time = 5;
  Object.defineProperties(video, {
    duration: { value: 60 },
    paused: { value: true },
    currentTime: {
      get: () => time,
      set: (next: number) => {
        time = next;
        video.dispatchEvent(new Event("seeked"));
      },
    },
    requestVideoFrameCallback: { value: (done: () => void) => done() },
    scrollIntoView: { value: vi.fn() },
    pause: { value: vi.fn() },
    getBoundingClientRect: { value: () => new DOMRect(10, 20, 320, 180) },
  });
  const scroll = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  await extract.main();
  const send = (type: string, args: Record<string, unknown> = {}) =>
    new Promise((resolve) => {
      addListener.mock.calls[0][0]({ type, ...args }, {}, resolve);
    });
  const frame = { ok: true, durationSeconds: 60, rect: { x: 10, y: 20, width: 320, height: 180 } };
  expect(await send("prepare-current-slide-frame")).toMatchObject({
    ...frame,
    currentTimeSeconds: 5,
  });
  expect(video.pause).not.toHaveBeenCalled();
  expect(
    await send("begin-slide-frame-capture", {
      state: { currentTime: 7, paused: true, scrollX: 11, scrollY: 22 },
    }),
  ).toEqual({ ok: true });
  expect(await send("prepare-slide-frame", { seconds: 12 })).toMatchObject({
    ...frame,
    currentTimeSeconds: 12,
  });
  expect(time).toBe(12);
  expect(await send("restore-slide-frame")).toEqual({ ok: true, restored: true });
  expect(time).toBe(7);
  expect(scroll).toHaveBeenCalledWith(11, 22);
  expect(await send("restore-slide-frame")).toEqual({ ok: true, restored: false });
});
