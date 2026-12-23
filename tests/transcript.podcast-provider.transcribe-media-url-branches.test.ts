import "./helpers/transcript-resources.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

type SpawnPlan = "ffmpeg-missing" | "ffmpeg-ok";

async function importPodcastProvider({ spawnPlan }: { spawnPlan: SpawnPlan }) {
  vi.resetModules();

  vi.doMock("node:child_process", () => ({
    spawn: (_cmd: string, args: string[]) => {
      if (_cmd === "ffprobe") {
        const handlers = new Map<string, (value?: unknown) => void>();
        const proc = {
          on(event: string, handler: (value?: unknown) => void) {
            handlers.set(event, handler);
            if (event === "error") queueMicrotask(() => handler(new Error("spawn ENOENT")));
            return proc;
          },
          stdout: { setEncoding: () => proc, on: () => proc },
        } as unknown;
        return proc;
      }

      if (_cmd !== "ffmpeg" || !args.includes("-version")) {
        throw new Error(`Unexpected spawn: ${_cmd} ${args.join(" ")}`);
      }

      const handlers = new Map<string, (value?: unknown) => void>();
      const proc = {
        on(event: string, handler: (value?: unknown) => void) {
          handlers.set(event, handler);
          if (spawnPlan === "ffmpeg-missing" && event === "error") {
            queueMicrotask(() => handler(new Error("spawn ENOENT")));
          }
          if (spawnPlan === "ffmpeg-ok" && event === "close") {
            queueMicrotask(() => handler(0));
          }
          if (spawnPlan === "ffmpeg-missing" && event === "close") {
            queueMicrotask(() => handler(1));
          }
          return proc;
        },
      } as unknown;
      return proc;
    },
  }));

  const mod = await import("../packages/core/src/content/transcript/providers/podcast.js");
  return mod;
}

const baseOptions = {
  fetch: vi.fn() as unknown as typeof fetch,
  scrapeWithFirecrawl: null as unknown as ((...args: unknown[]) => unknown) | null,
  apifyApiToken: null,
  youtubeTranscriptMode: "auto" as const,
  ytDlpPath: null as string | null,
  groqApiKey: null as string | null,
  falApiKey: null as string | null,
  openaiApiKey: "OPENAI" as string | null,
};

describe("podcast provider - transcribeMediaUrl branch coverage", () => {
  beforeEach(() => {
    vi.stubEnv("SUMMARIZE_DISABLE_FFMPEG_WASM", "1");
  });

  it.each([30_000_000, 20_000_000, null])(
    "never transcribes just the beginning of an oversized enclosure without FFmpeg (size %s)",
    async (size) => {
      const { fetchTranscript } = await importPodcastProvider({ spawnPlan: "ffmpeg-missing" });
      const xml =
        '<rss><channel><item><enclosure url="https://example.com/episode.mp3" type="audio/mpeg"/></item></channel></rss>';
      const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === "HEAD")
          return new Response(null, {
            headers: {
              "content-type": "audio/mpeg",
              ...(size ? { "content-length": String(size) } : {}),
            },
          });
        const partial = Boolean(new Headers(init?.headers).get("range"));
        return new Response(new Uint8Array(partial ? 25_000_000 : 30_000_000), {
          status: partial ? 206 : 200,
          headers: partial ? { "content-range": "bytes 0-24999999/30000000" } : {},
        });
      });
      const openaiFetch = vi.fn(async () => Response.json({ text: "only the beginning" }));
      try {
        vi.stubGlobal("fetch", openaiFetch);
        const result = await fetchTranscript(
          { url: "https://example.com/feed.xml", html: xml, resourceKey: null },
          { ...baseOptions, fetch: fetchImpl },
        );
        expect(openaiFetch).not.toHaveBeenCalled();
        expect(result.text).toBeNull();
        expect(result.notes).toMatch(/install ffmpeg/i);
      } finally {
        vi.unstubAllGlobals();
        vi.doUnmock("node:child_process");
      }
    },
  );

  it("transcribes a podcast enclosure through Deepgram", async () => {
    const { fetchTranscript } = await importPodcastProvider({ spawnPlan: "ffmpeg-missing" });
    const enclosureUrl = "https://example.com/episode.mp3";
    const xml = `<rss><channel><item><enclosure url="${enclosureUrl}" type="audio/mpeg"/></item></channel></rss>`;
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? "GET").toUpperCase() === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: {
            "content-type": "audio/mpeg",
            "content-length": String(30 * 1024 * 1024),
          },
        });
      }
      expect(init?.headers).toBeUndefined();
      return new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "audio/mpeg" },
      });
    });
    const deepgramFetch = vi.fn(async () =>
      Response.json({
        results: {
          channels: [{ alternatives: [{ transcript: "Deepgram podcast transcript" }] }],
          utterances: [{ start: 0.25, end: 1.5, transcript: "Deepgram podcast transcript" }],
        },
      }),
    );

    try {
      vi.stubGlobal("fetch", deepgramFetch);
      const result = await fetchTranscript(
        { url: "https://example.com/feed.xml", html: xml, resourceKey: null },
        {
          ...baseOptions,
          fetch: fetchImpl as unknown as typeof fetch,
          openaiApiKey: null,
          deepgramApiKey: "DG",
          transcriptTimestamps: true,
        },
      );

      expect(result.source).toBe("whisper");
      expect(result.text).toBe("Deepgram podcast transcript");
      expect(result.segments).toEqual([
        { startMs: 250, endMs: 1500, text: "Deepgram podcast transcript" },
      ]);
      expect(result.metadata?.transcriptionProvider).toBe("deepgram");
      expect(String(result.notes)).not.toContain("ffmpeg not available");
    } finally {
      vi.unstubAllGlobals();
      vi.doUnmock("node:child_process");
    }
  });

  it("preserves Deepgram timestamp segments for in-memory podcast media", async () => {
    const { fetchTranscript } = await importPodcastProvider({ spawnPlan: "ffmpeg-missing" });
    const enclosureUrl = "https://example.com/short.mp3";
    const xml = `<rss><channel><item><enclosure url="${enclosureUrl}" type="audio/mpeg"/></item></channel></rss>`;
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? "GET").toUpperCase() === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: { "content-type": "audio/mpeg", "content-length": "3" },
        });
      }
      return new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "audio/mpeg" },
      });
    });
    const deepgramFetch = vi.fn(async () =>
      Response.json({
        results: {
          channels: [{ alternatives: [{ transcript: "Short episode" }] }],
          utterances: [{ start: 1, end: 2.25, transcript: "Short episode" }],
        },
      }),
    );

    try {
      vi.stubGlobal("fetch", deepgramFetch);
      const result = await fetchTranscript(
        { url: "https://example.com/feed.xml", html: xml, resourceKey: null },
        {
          ...baseOptions,
          fetch: fetchImpl as unknown as typeof fetch,
          openaiApiKey: null,
          deepgramApiKey: "DG",
          transcriptTimestamps: true,
        },
      );

      expect(result.text).toBe("Short episode");
      expect(result.segments).toEqual([{ startMs: 1000, endMs: 2250, text: "Short episode" }]);
    } finally {
      vi.unstubAllGlobals();
      vi.doUnmock("node:child_process");
    }
  });

  it("falls back when HEAD fails by downloading to a temp file", async () => {
    const { fetchTranscript } = await importPodcastProvider({ spawnPlan: "ffmpeg-ok" });
    const enclosureUrl = "https://example.com/episode.mp3";
    const xml = `<rss><channel><item><enclosure url="${enclosureUrl}" type="audio/mpeg"/></item></channel></rss>`;

    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "HEAD") {
        throw new Error("no head");
      }
      expect(url).toBe(enclosureUrl);
      return new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "audio/mpeg" },
      });
    });

    const openaiFetch = vi.fn(async () => {
      return new Response(JSON.stringify({ text: "ok" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    try {
      vi.stubGlobal("fetch", openaiFetch);
      const result = await fetchTranscript(
        { url: "https://example.com/feed.xml", html: xml, resourceKey: null },
        { ...baseOptions, fetch: fetchImpl as unknown as typeof fetch },
      );

      expect(result.source).toBe("whisper");
      expect(result.text).toBe("ok");
    } finally {
      vi.unstubAllGlobals();
      vi.doUnmock("node:child_process");
    }
  });

  it("rejects remote media that exceeds MAX_REMOTE_MEDIA_BYTES", async () => {
    const { fetchTranscript } = await importPodcastProvider({ spawnPlan: "ffmpeg-ok" });
    const enclosureUrl = "https://example.com/episode.mp3";
    const xml = `<rss><channel><item><enclosure url="${enclosureUrl}" type="audio/mpeg"/></item></channel></rss>`;

    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: { "content-type": "audio/mpeg", "content-length": String(999 * 1024 * 1024) },
        });
      }
      throw new Error("should not download");
    });

    const result = await fetchTranscript(
      { url: "https://example.com/feed.xml", html: xml, resourceKey: null },
      { ...baseOptions, fetch: fetchImpl as unknown as typeof fetch },
    );

    expect(result.text).toBeNull();
    expect(result.source).toBeNull();
    expect(result.notes).toContain("Remote media too large");
  });

  it("honors smaller configured remote media caps on file downloads", async () => {
    const { fetchTranscript } = await importPodcastProvider({ spawnPlan: "ffmpeg-missing" });
    const enclosureUrl = "https://example.com/episode.mp3";
    const xml = `<rss><channel><item><enclosure url="${enclosureUrl}" type="audio/mpeg"/></item></channel></rss>`;
    const maxBytes = 64 * 1024;
    let chunkIndex = 0;

    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "HEAD") {
        return new Response(null, { headers: { "content-length": String(maxBytes) } });
      }
      expect(new Headers(init?.headers).has("range")).toBe(false);
      return new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            chunkIndex += 1;
            if (chunkIndex === 1) {
              controller.enqueue(new Uint8Array(maxBytes));
              return;
            }
            if (chunkIndex === 2) {
              controller.enqueue(new Uint8Array(1));
              return;
            }
            controller.close();
          },
        }),
        { status: 200, headers: { "content-type": "audio/mpeg" } },
      );
    });

    const result = await fetchTranscript(
      { url: "https://example.com/feed.xml", html: xml, resourceKey: null },
      {
        ...baseOptions,
        fetch: fetchImpl as unknown as typeof fetch,
        transcription: { remoteMediaMaxBytes: maxBytes },
      },
    );

    expect(result.text).toBeNull();
    expect(result.source).toBeNull();
    expect(result.notes).toContain("Remote media too large");
  });

  it("handles a small file download even when Response.body is null", async () => {
    const { fetchTranscript } = await importPodcastProvider({ spawnPlan: "ffmpeg-missing" });
    const enclosureUrl = "https://example.com/episode.mp3";
    const xml = `<rss><channel><item><enclosure url="${enclosureUrl}" type="audio/mpeg"/></item></channel></rss>`;

    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: { "content-type": "audio/mpeg", "content-length": "3" },
        });
      }

      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "audio/mpeg" }),
        body: null,
        async arrayBuffer() {
          return new Uint8Array([1, 2, 3]).buffer;
        },
      } as unknown as Response;
    });

    const openaiFetch = vi.fn(async () => {
      return new Response(JSON.stringify({ text: "ok" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    try {
      vi.stubGlobal("fetch", openaiFetch);
      const result = await fetchTranscript(
        { url: "https://example.com/feed.xml", html: xml, resourceKey: null },
        { ...baseOptions, fetch: fetchImpl as unknown as typeof fetch },
      );

      expect(result.source).toBe("whisper");
      expect(result.text).toBe("ok");
      expect(String(result.notes)).not.toContain("Transcribed first");
    } finally {
      vi.unstubAllGlobals();
      vi.doUnmock("node:child_process");
    }
  });

  it("handles file downloads even when Response.body is null", async () => {
    const { fetchTranscript } = await importPodcastProvider({ spawnPlan: "ffmpeg-ok" });
    const enclosureUrl = "https://example.com/episode.mp3";
    const xml = `<rss><channel><item><enclosure url="${enclosureUrl}" type="audio/mpeg"/></item></channel></rss>`;

    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "HEAD") {
        // Force the temp-file path even though the download itself is tiny.
        return new Response(null, {
          status: 200,
          headers: { "content-type": "audio/mpeg", "content-length": String(50 * 1024 * 1024) },
        });
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "audio/mpeg" }),
        body: null,
        async arrayBuffer() {
          return new Uint8Array([1, 2, 3]).buffer;
        },
      } as unknown as Response;
    });

    const openaiFetch = vi.fn(async () => {
      return new Response(JSON.stringify({ text: "ok" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    try {
      vi.stubGlobal("fetch", openaiFetch);
      const result = await fetchTranscript(
        { url: "https://example.com/feed.xml", html: xml, resourceKey: null },
        { ...baseOptions, fetch: fetchImpl as unknown as typeof fetch },
      );

      expect(result.source).toBe("whisper");
      expect(result.text).toBe("ok");
    } finally {
      vi.unstubAllGlobals();
      vi.doUnmock("node:child_process");
    }
  });
});
