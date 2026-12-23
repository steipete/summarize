import { afterEach, describe, expect, it, vi } from "vitest";
import { loadWhisperTranscriber } from "../apps/chrome-extension/src/entrypoints/offscreen/whisper";

describe("Chrome local Whisper loader", () => {
  const gpu = { requestAdapter: async () => ({}) };
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(["missing", "rejected", "stalled"])(
    "starts directly on CPU when the WebGPU adapter is %s",
    async (mode) => {
      vi.useFakeTimers();
      const requestAdapter = vi.fn(async () => {
        if (mode === "rejected") throw new Error("Unavailable");
        if (mode === "stalled") return await new Promise<never>(() => {});
        return null;
      });
      const createPipeline = vi.fn().mockResolvedValue(vi.fn());
      const result = loadWhisperTranscriber({
        gpu: { requestAdapter },
        onStatus: vi.fn(),
        createPipeline,
      });
      await vi.advanceTimersByTimeAsync(3000);
      await result;
      expect(requestAdapter).toHaveBeenCalledWith({ powerPreference: "high-performance" });
      expect(createPipeline.mock.calls.map(([device]) => device)).toEqual(["wasm"]);
    },
  );

  it("falls back to WASM when WebGPU initialization stalls", async () => {
    vi.useFakeTimers();
    const statuses: string[] = [];
    const transcriber = vi.fn();
    const createPipeline = vi
      .fn()
      .mockImplementationOnce(async () => await new Promise(() => {}))
      .mockResolvedValueOnce(transcriber);

    const result = loadWhisperTranscriber({
      gpu,
      onStatus: (status) => statuses.push(status),
      createPipeline,
      webGpuTimeoutMs: 100,
      wasmTimeoutMs: 100,
    });
    await vi.advanceTimersByTimeAsync(100);

    await expect(result).resolves.toBe(transcriber);
    expect(createPipeline.mock.calls.map(([device]) => device)).toEqual(["webgpu", "wasm"]);
    expect(statuses).toContain("WebGPU model load stalled; retrying on CPU...");
  });

  it("fails instead of hanging when CPU initialization stalls", async () => {
    vi.useFakeTimers();
    const result = loadWhisperTranscriber({
      onStatus: vi.fn(),
      createPipeline: async () => await new Promise(() => {}),
      wasmTimeoutMs: 100,
    });
    const rejection = expect(result).rejects.toThrow("CPU Whisper model initialization timed out.");
    await vi.advanceTimersByTimeAsync(100);

    await rejection;
  });

  it("disposes a WebGPU pipeline that resolves after the CPU fallback wins", async () => {
    vi.useFakeTimers();
    let resolveWebGpu:
      | ((value: ReturnType<typeof vi.fn> & { dispose: ReturnType<typeof vi.fn> }) => void)
      | null = null;
    const lateWebGpu = Object.assign(vi.fn(), { dispose: vi.fn(async () => {}) });
    const cpu = Object.assign(vi.fn(), { dispose: vi.fn(async () => {}) });
    const createPipeline = vi
      .fn()
      .mockImplementationOnce(
        async () =>
          await new Promise<typeof lateWebGpu>((resolve) => {
            resolveWebGpu = resolve;
          }),
      )
      .mockResolvedValueOnce(cpu);

    const result = loadWhisperTranscriber({
      gpu,
      onStatus: vi.fn(),
      createPipeline,
      webGpuTimeoutMs: 100,
      wasmTimeoutMs: 100,
    });
    await vi.advanceTimersByTimeAsync(100);
    await expect(result).resolves.toBe(cpu);

    resolveWebGpu?.(lateWebGpu);
    await vi.runAllTimersAsync();
    expect(lateWebGpu.dispose).toHaveBeenCalledOnce();
  });
});
