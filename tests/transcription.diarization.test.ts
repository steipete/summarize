import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { transcribeMediaFileWithDiarization } from "../packages/core/src/transcription/whisper/diarization.js";
import {
  parseElevenLabsDiarizedSegments,
  transcribeFileWithElevenLabsDiarization,
} from "../packages/core/src/transcription/whisper/elevenlabs.js";
const ffmpegMocks = vi.hoisted(() => ({
  isFfmpegAvailable: vi.fn(async () => true),
  runFfmpegTranscodeToMp3: vi.fn(),
}));

vi.mock("../packages/core/src/transcription/whisper/ffmpeg.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../packages/core/src/transcription/whisper/ffmpeg.js")>();
  return { ...actual, ...ffmpegMocks };
});

describe("transcription diarization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ffmpegMocks.isFfmpegAvailable.mockReset();
    ffmpegMocks.isFfmpegAvailable.mockResolvedValue(true);
    ffmpegMocks.runFfmpegTranscodeToMp3.mockReset();
    ffmpegMocks.runFfmpegTranscodeToMp3.mockImplementation(async ({ outputPath }) => {
      await writeFile(outputPath, new Uint8Array([4, 5, 6]));
    });
  });

  it("rejects unsupported runtime provider values before sending audio", async () => {
    const { transcribeMediaWithWhisper } =
      await import("../packages/core/src/transcription/whisper.js");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    try {
      await expect(
        transcribeMediaWithWhisper({
          bytes: new Uint8Array([1]),
          filename: "voice.mp3",
          mediaType: "audio/mpeg",
          groqApiKey: null,
          openaiApiKey: null,
          falApiKey: null,
          elevenlabsApiKey: "test",
          diarization: "unsupported" as never,
        }),
      ).rejects.toThrow("Use ElevenLabs");
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("groups ElevenLabs words into speaker-labelled segments", () => {
    expect(
      parseElevenLabsDiarizedSegments([
        { text: "Hello", start: 0, end: 0.4, speaker_id: "speaker_1" },
        { text: ",", start: 0.4, end: 0.5, speaker_id: "speaker_1" },
        { text: "world", start: 0.5, end: 0.9, speaker_id: "speaker_1" },
        { text: "Hi", start: 1.1, end: 1.4, speaker_id: "speaker_2" },
      ]),
    ).toEqual([
      { startMs: 0, endMs: 900, text: "Hello, world", speaker: "Speaker 1" },
      { startMs: 1100, endMs: 1400, text: "Hi", speaker: "Speaker 2" },
    ]);
  });

  it("sends ElevenLabs Scribe v2 diarization fields and formats output", async () => {
    const root = await mkdtemp(join(tmpdir(), "summarize-elevenlabs-diarize-"));
    const filePath = join(root, "audio.mp3");
    await writeFile(filePath, new Uint8Array([1, 2, 3]));
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const form = init?.body as FormData;
      expect(form.get("model_id")).toBe("scribe_v2");
      expect(form.get("diarize")).toBe("true");
      expect(form.get("timestamps_granularity")).toBe("word");
      expect(init?.headers).toEqual({ "xi-api-key": "ELEVEN" });
      expect(Object.hasOwn(init ?? {}, "dispatcher")).toBe(false);
      return new Response(
        JSON.stringify({
          words: [
            { text: "Hello", start: 0, end: 0.5, speaker_id: "speaker_1" },
            { text: "Hi", start: 0.7, end: 1, speaker_id: "speaker_2" },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    try {
      const result = await transcribeFileWithElevenLabsDiarization({
        filePath,
        mediaType: "audio/mpeg",
        filename: "audio.mp3",
        apiKey: "ELEVEN",
        fetchImpl: fetchMock,
      });
      expect(result.provider).toBe("elevenlabs");
      expect(result.text).toBe("Speaker 1: Hello\nSpeaker 2: Hi");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("extends native fetch timeouts through the configured dispatcher", async () => {
    const root = await mkdtemp(join(tmpdir(), "summarize-elevenlabs-timeout-"));
    const filePath = join(root, "audio.mp3");
    await writeFile(filePath, new Uint8Array([1, 2, 3]));
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
      return new Response(
        JSON.stringify({
          words: [{ text: "Hello", start: 0, end: 0.5, speaker_id: "speaker_1" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const dispatcherV1Symbol = Symbol.for("undici.globalDispatcher.1");
    const dispatcherV2Symbol = Symbol.for("undici.globalDispatcher.2");
    const originalV1 = Object.getOwnPropertyDescriptor(globalThis, dispatcherV1Symbol);
    const originalV2 = Object.getOwnPropertyDescriptor(globalThis, dispatcherV2Symbol);
    const dispatchV1 = vi.fn(() => true);
    const dispatchV2 = vi.fn(() => true);
    const configuredV1 = { dispatch: dispatchV1 };
    const configuredV2 = { dispatch: dispatchV2 };
    Reflect.set(globalThis, dispatcherV1Symbol, configuredV1);
    Reflect.set(globalThis, dispatcherV2Symbol, configuredV2);
    vi.stubGlobal("fetch", fetchMock);

    try {
      const result = await transcribeFileWithElevenLabsDiarization({
        filePath,
        mediaType: "audio/mpeg",
        filename: "audio.mp3",
        apiKey: "ELEVEN",
      });

      expect(result.provider).toBe("elevenlabs");
      const requestInit = fetchMock.mock.calls[0]?.[1] as
        | (RequestInit & {
            dispatcher?: {
              dispatch: (options: Record<string, unknown>, handler: unknown) => boolean;
            };
          })
        | undefined;
      const dispatcher = requestInit?.dispatcher;
      expect(dispatcher).toBeDefined();
      expect(requestInit?.signal).toBeInstanceOf(AbortSignal);

      const handlerV1 = { onConnect: vi.fn() };
      const handlerV2 = { onRequestStart: vi.fn() };
      expect(dispatcher?.dispatch({ path: "/v1", headersTimeout: 300_000 }, handlerV1)).toBe(true);
      expect(dispatcher?.dispatch({ path: "/v2", bodyTimeout: 300_000 }, handlerV2)).toBe(true);
      expect(dispatchV1).toHaveBeenCalledWith(
        { path: "/v1", headersTimeout: 0, bodyTimeout: 0 },
        handlerV1,
      );
      expect(dispatchV2).toHaveBeenCalledWith(
        { path: "/v2", headersTimeout: 0, bodyTimeout: 0 },
        handlerV2,
      );
      expect(Reflect.get(globalThis, dispatcherV1Symbol)).toBe(configuredV1);
      expect(Reflect.get(globalThis, dispatcherV2Symbol)).toBe(configuredV2);
    } finally {
      vi.unstubAllGlobals();
      restoreGlobalProperty(dispatcherV1Symbol, originalV1);
      restoreGlobalProperty(dispatcherV2Symbol, originalV2);
      await rm(root, { recursive: true, force: true });
    }
  });

  it("uses the Node native dispatcher contract for default ElevenLabs requests", async () => {
    const root = await mkdtemp(join(tmpdir(), "summarize-elevenlabs-native-fetch-"));
    const filePath = join(root, "audio.mp3");
    await writeFile(filePath, new Uint8Array([1, 2, 3]));
    const server = createServer((request, response) => {
      request.resume();
      request.once("end", () => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            words: [{ text: "Hello", start: 0, end: 0.5, speaker_id: "speaker_1" }],
          }),
        );
      });
    });

    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("test server has no TCP port");

      const result = await transcribeFileWithElevenLabsDiarization({
        filePath,
        mediaType: "audio/mpeg",
        filename: "audio.mp3",
        apiKey: "ELEVEN",
        baseUrl: `http://127.0.0.1:${address.port}/speech-to-text`,
      });

      expect(result.provider).toBe("elevenlabs");
      expect(result.text).toBe("Speaker 1: Hello");
    } finally {
      server.closeAllConnections();
      if (server.listening) {
        await new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        });
      }
      await rm(root, { recursive: true, force: true });
    }
  });

  it("extracts mono audio for ElevenLabs video diarization", async () => {
    const root = await mkdtemp(join(tmpdir(), "summarize-elevenlabs-video-diarize-"));
    const filePath = join(root, "interview.mp4");
    await writeFile(filePath, new Uint8Array([1, 2, 3]));
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const form = init?.body as FormData;
      const file = form.get("file") as File;
      expect(file.name).toBe("audio.mp3");
      expect(file.type).toBe("audio/mpeg");
      return new Response(
        JSON.stringify({
          words: [{ text: "Hello", start: 0, end: 1, speaker_id: "speaker_1" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    try {
      vi.stubGlobal("fetch", fetchMock);
      const result = await transcribeMediaFileWithDiarization({
        filePath,
        mediaType: "video/mp4",
        filename: "interview.mp4",
        elevenlabsApiKey: "ELEVEN",
        totalDurationSeconds: 60,
      });
      expect(result.provider).toBe("elevenlabs");
      expect(ffmpegMocks.runFfmpegTranscodeToMp3).toHaveBeenCalledWith({
        inputPath: filePath,
        outputPath: expect.stringMatching(/summarize-diarize-audio-.*\.mp3$/),
        bitrateKbps: 32,
      });
    } finally {
      vi.unstubAllGlobals();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("preserves the original video when local audio extraction is unavailable", async () => {
    const root = await mkdtemp(join(tmpdir(), "summarize-video-diarize-no-ffmpeg-"));
    const filePath = join(root, "interview.mp4");
    await writeFile(filePath, new Uint8Array([1, 2, 3]));
    ffmpegMocks.isFfmpegAvailable.mockResolvedValueOnce(false);
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const form = init?.body as FormData;
      const file = form.get("file") as File;
      expect(file.name).toBe("interview.mp4");
      expect(file.type).toBe("video/mp4");
      return new Response(
        JSON.stringify({
          words: [{ text: "Hello", start: 0, end: 1, speaker_id: "speaker_1" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    try {
      vi.stubGlobal("fetch", fetchMock);
      const result = await transcribeMediaFileWithDiarization({
        filePath,
        mediaType: "video/mp4",
        filename: "interview.mp4",
        elevenlabsApiKey: "ELEVEN",
        totalDurationSeconds: 60,
      });
      expect(result.provider).toBe("elevenlabs");
      expect(result.notes).toContain(
        "Diarization: local audio extraction unavailable; uploading the original video",
      );
      expect(ffmpegMocks.runFfmpegTranscodeToMp3).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      await rm(root, { recursive: true, force: true });
    }
  });
});
function restoreGlobalProperty(symbol: symbol, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor) {
    Object.defineProperty(globalThis, symbol, descriptor);
  } else {
    Reflect.deleteProperty(globalThis, symbol);
  }
}
