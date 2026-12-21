import { afterEach, describe, expect, it, vi } from "vitest";
import { createTranscriptionChannel } from "../apps/chrome-extension/src/entrypoints/background/offscreen-transcription";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("offscreen transcription", () => {
  it.each(["browser-media", "youtube-local"] as const)(
    "isolates concurrent %s progress and removes settled requests",
    async (channel) => {
      const listeners: Array<(message: unknown) => void> = [];
      const first = Promise.withResolvers<string>();
      const second = Promise.withResolvers<string>();
      const sendMessage = vi
        .fn()
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise);
      vi.stubGlobal("chrome", {
        runtime: {
          sendMessage,
          onMessage: {
            addListener: (listener: (message: unknown) => void) => listeners.push(listener),
          },
        },
      });
      const service = createTranscriptionChannel<string>(channel);
      service.listen();
      service.listen();
      expect(listeners).toHaveLength(1);
      const onFirst = vi.fn();
      const onSecond = vi.fn();
      const a = service.transcribe({ maxChars: 10 }, onFirst);
      const b = service.transcribe({ maxChars: 20 }, onSecond);
      const requestId = sendMessage.mock.calls[1][0].requestId;
      expect(sendMessage.mock.calls[1][0]).toEqual({
        requestId,
        type: `${channel}:transcribe`,
        target: "offscreen",
        maxChars: 20,
      });
      const update = { requestId, type: `${channel}:progress`, status: "Working" };
      listeners[0]({ ...update, type: "other:progress" });
      listeners[0](update);
      second.resolve("B");
      await expect(b).resolves.toBe("B");
      listeners[0](update);
      first.resolve("A");
      await expect(a).resolves.toBe("A");
      expect(onFirst).not.toHaveBeenCalled();
      expect(onSecond.mock.calls).toEqual([["Working"]]);
    },
  );

  it("clears pending progress when the worker times out", async () => {
    vi.useFakeTimers();
    const sendMessage = vi.fn((_message: { requestId: string }) => new Promise(() => {}));
    const addListener = vi.fn();
    vi.stubGlobal("chrome", { runtime: { sendMessage, onMessage: { addListener } } });
    const service = createTranscriptionChannel("youtube-local");
    service.listen();
    const progress = vi.fn();
    const rejected = expect(service.transcribe({}, progress)).rejects.toThrow(
      "Local YouTube transcription timed out.",
    );
    await vi.advanceTimersByTimeAsync(15 * 60 * 1000);
    await rejected;
    addListener.mock.calls[0][0]({
      type: "youtube-local:progress",
      requestId: sendMessage.mock.calls[0][0].requestId,
      status: "Late",
    });
    expect(progress).not.toHaveBeenCalled();
  });
});
