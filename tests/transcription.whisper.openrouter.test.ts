import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveTranscriptionConfig } from "../packages/core/src/content/transcript/transcription-config.js";
import {
  OPENROUTER_APP_TITLE,
  OPENROUTER_HTTP_REFERER,
} from "../packages/core/src/openai/base-url.js";
import { MAX_OPENAI_UPLOAD_BYTES } from "../packages/core/src/transcription/whisper/constants.js";
import {
  MAX_OPENROUTER_UPLOAD_BYTES,
  parseOpenRouterTranscriptionResponse,
  transcribeFileWithOpenRouter,
  transcribeWithOpenRouter,
} from "../packages/core/src/transcription/whisper/openrouter.js";
import {
  DEFAULT_OPENROUTER_TRANSCRIPTION_MODEL,
  isOpenRouterTranscriptionEnabled,
  resolveOpenRouterTranscriptionApiKey,
} from "../packages/core/src/transcription/whisper/provider-setup.js";

const successPayload = {
  text: "Hello from OpenRouter.",
  segments: [
    { start: 0.12, end: 1.5, text: "Hello from OpenRouter." },
    { start: 2, end: 2.75, text: "Second sentence.", speaker: "spk_1" },
  ],
};

describe("transcription/whisper openrouter", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("uploads multipart audio with attribution headers and parses segments", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input.toString());
      expect(url.toString()).toBe("https://openrouter.ai/api/v1/audio/transcriptions");
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBe("Bearer OR-KEY");
      expect(headers.get("http-referer")).toBe(OPENROUTER_HTTP_REFERER);
      expect(headers.get("x-title")).toBe(OPENROUTER_APP_TITLE);
      expect(init?.body).toBeInstanceOf(FormData);
      const form = init?.body as FormData;
      expect(form.get("model")).toBe(DEFAULT_OPENROUTER_TRANSCRIPTION_MODEL);
      expect(form.get("response_format")).toBe("verbose_json");
      const file = form.get("file");
      expect(file).toBeInstanceOf(Blob);
      expect((file as File).name).toBe("clip.mp3");
      return Response.json(successPayload);
    });

    const result = await transcribeWithOpenRouter(
      new Uint8Array([1, 2, 3]),
      "audio/mpeg",
      "clip",
      "OR-KEY",
      { fetchImpl: fetchMock },
    );

    expect(result).toEqual({
      text: "Hello from OpenRouter.",
      segments: [
        { startMs: 120, endMs: 1500, text: "Hello from OpenRouter." },
        { startMs: 2000, endMs: 2750, text: "Second sentence.", speaker: "spk_1" },
      ],
    });
  });

  it("supports direct file upload and SUMMARIZE_OPENROUTER_TRANSCRIPTION_MODEL override", async () => {
    const root = await mkdtemp(join(tmpdir(), "summarize-openrouter-stt-"));
    const filePath = join(root, "sample.mp3");
    await writeFile(filePath, new Uint8Array([1, 2, 3, 4]));
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const form = init?.body as FormData;
      expect(form.get("model")).toBe("openai/whisper-large-v3");
      const file = form.get("file") as File;
      expect(file).toBeInstanceOf(Blob);
      expect(file.name).toBe("sample.mp3");
      return Response.json({ text: "File transcript." });
    });

    try {
      const result = await transcribeFileWithOpenRouter({
        filePath,
        mediaType: "audio/mpeg",
        apiKey: "OR-KEY",
        fetchImpl: fetchMock,
        env: { SUMMARIZE_OPENROUTER_TRANSCRIPTION_MODEL: "openai/whisper-large-v3" },
      });
      expect(result).toEqual({ text: "File transcript.", segments: null });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("requires explicit opt-in and ignores OPENROUTER_API_KEY alone", () => {
    expect(isOpenRouterTranscriptionEnabled({ OPENROUTER_API_KEY: "or-key" })).toBe(false);
    expect(
      resolveOpenRouterTranscriptionApiKey({ env: { OPENROUTER_API_KEY: "or-key" } }),
    ).toBeNull();
    expect(
      resolveTranscriptionConfig({ env: { OPENROUTER_API_KEY: "or-key" } }).openrouterApiKey,
    ).toBeNull();

    for (const flag of ["1", "true", "YES", " on "]) {
      expect(
        resolveOpenRouterTranscriptionApiKey({
          env: { OPENROUTER_API_KEY: "or-key", SUMMARIZE_OPENROUTER_TRANSCRIPTION: flag },
        }),
      ).toBe("or-key");
    }

    expect(
      resolveOpenRouterTranscriptionApiKey({
        env: {
          OPENROUTER_API_KEY: "or-key",
          SUMMARIZE_OPENROUTER_TRANSCRIPTION_MODEL: "openai/whisper-large-v3",
        },
      }),
    ).toBe("or-key");

    expect(
      resolveOpenRouterTranscriptionApiKey({
        env: {},
        openrouterApiKey: "explicit-or-key",
      }),
    ).toBe("explicit-or-key");
  });

  it("runs OpenRouter last in the cloud fallback chain when opted in", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = input.toString();
      if (url.includes("openai.com")) {
        return new Response("openai down", { status: 503 });
      }
      if (url.includes("openrouter.ai")) {
        return Response.json({ text: "Recovered via OpenRouter." });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubEnv("SUMMARIZE_DISABLE_LOCAL_WHISPER_CPP", "1");
    vi.stubGlobal("fetch", fetchMock);
    const { transcribeMediaWithWhisper } =
      await import("../packages/core/src/transcription/whisper.js");

    const result = await transcribeMediaWithWhisper({
      bytes: new Uint8Array([1, 2, 3]),
      mediaType: "audio/mpeg",
      filename: "audio.mp3",
      groqApiKey: null,
      openaiApiKey: "OPENAI-KEY",
      falApiKey: null,
      openrouterApiKey: "OR-KEY",
    });

    expect(result.provider).toBe("openrouter");
    expect(result.text).toBe("Recovered via OpenRouter.");
    expect(result.notes.some((n) => n.includes("falling back to OpenRouter"))).toBe(true);
  });

  it("bounds HTTP error details and parses edge response payloads", async () => {
    const longDetail = "x".repeat(400);
    const fetchMock = vi.fn(async () => new Response(longDetail, { status: 401 }));

    await expect(
      transcribeWithOpenRouter(new Uint8Array([1, 2, 3]), "audio/mpeg", "a.mp3", "BAD", {
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow(/^OpenRouter transcription failed \(401\): x{200}…$/);

    expect(parseOpenRouterTranscriptionResponse(null)).toEqual({ text: null, segments: null });
    expect(
      parseOpenRouterTranscriptionResponse({
        segments: [{ start: 1.5, end: 3.0, text: "  segment only  " }],
      }),
    ).toEqual({
      text: "segment only",
      segments: [{ startMs: 1500, endMs: 3000, text: "segment only" }],
    });
  });

  it("uses json format for gpt-4o-transcribe models and falls back from 400 verbose_json", async () => {
    const seenFormats: Array<string | null> = [];
    const gptFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const form = init?.body as FormData;
      seenFormats.push(form.get("response_format") as string | null);
      return Response.json({ text: "GPT-4o transcript." });
    });

    const gptRes = await transcribeWithOpenRouter(
      new Uint8Array([1, 2, 3]),
      "audio/mpeg",
      "clip.mp3",
      "OR-KEY",
      {
        fetchImpl: gptFetch,
        env: { SUMMARIZE_OPENROUTER_TRANSCRIPTION_MODEL: "openai/gpt-4o-transcribe" },
      },
    );
    expect(seenFormats).toEqual(["json"]);
    expect(gptRes).toEqual({ text: "GPT-4o transcript.", segments: null });

    const fallbackFormats: Array<string | null> = [];
    const fallbackFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const form = init?.body as FormData;
      const fmt = form.get("response_format") as string | null;
      fallbackFormats.push(fmt);
      if (fmt === "verbose_json") {
        return new Response("response_format verbose_json is not supported by this model", {
          status: 400,
        });
      }
      return Response.json({ text: "Fallback json transcript." });
    });

    const fallbackRes = await transcribeWithOpenRouter(
      new Uint8Array([1, 2, 3]),
      "audio/mpeg",
      "clip.mp3",
      "OR-KEY",
      {
        fetchImpl: fallbackFetch,
        env: { SUMMARIZE_OPENROUTER_TRANSCRIPTION_MODEL: "custom/audio-model" },
      },
    );
    expect(fallbackFormats).toEqual(["verbose_json", "json"]);
    expect(fallbackRes).toEqual({ text: "Fallback json transcript.", segments: null });
  });

  it("enforces OpenRouter 25 MB multipart limit and avoids oversized unchunked uploads", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const form = init?.body as FormData;
      const file = form.get("file") as Blob;
      expect(file.size).toBeLessThanOrEqual(MAX_OPENAI_UPLOAD_BYTES);
      return Response.json({ text: "Bounded upload." });
    });

    const oversizedDirect = new Uint8Array(MAX_OPENROUTER_UPLOAD_BYTES + 1);
    await expect(
      transcribeWithOpenRouter(oversizedDirect, "audio/mpeg", "huge.mp3", "OR-KEY", {
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow(/exceeds 25 MB limit/);
    expect(fetchMock).not.toHaveBeenCalled();

    const oversizedBytes = new Uint8Array(MAX_OPENAI_UPLOAD_BYTES + 1024);
    vi.stubEnv("SUMMARIZE_DISABLE_LOCAL_WHISPER_CPP", "1");
    vi.stubEnv("SUMMARIZE_DISABLE_FFMPEG_WASM", "1");
    vi.stubEnv("PATH", "");
    vi.stubGlobal("fetch", fetchMock);
    vi.resetModules();
    const { transcribeMediaWithWhisper } =
      await import("../packages/core/src/transcription/whisper.js");
    const result = await transcribeMediaWithWhisper({
      bytes: oversizedBytes,
      mediaType: "audio/mpeg",
      filename: "podcast.mp3",
      groqApiKey: null,
      openaiApiKey: null,
      falApiKey: null,
      openrouterApiKey: "OR-KEY",
    });
    expect(result.provider).toBe("openrouter");
    expect(result.text).toBe("Bounded upload.");
    expect(result.notes.some((n) => n.includes("Media too large for OpenRouter upload"))).toBe(
      true,
    );
  });
});
