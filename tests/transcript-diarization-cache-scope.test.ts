import { describe, expect, it, vi } from "vitest";
import type { CacheState, CacheStore } from "../src/cache.js";
import { scopeTranscriptCacheForDiarization } from "../src/shared/transcript-diarization-cache-scope.js";

function makeCacheState() {
  const get = vi.fn<CacheStore["transcriptCache"]["get"]>(async () => null);
  const set = vi.fn(async () => {});
  const store: CacheStore = {
    getText: () => null,
    getJson: () => null,
    setText: () => {},
    setJson: () => {},
    clear: () => {},
    close: () => {},
    transcriptCache: { get, set },
  };
  const cache: CacheState = {
    mode: "default",
    store,
    ttlMs: 0,
    maxBytes: 0,
    path: null,
  };
  return { cache, get, set };
}

describe("transcript diarization cache scope", () => {
  it("keeps plain transcript lookups separate", () => {
    const { cache } = makeCacheState();
    expect(scopeTranscriptCacheForDiarization(cache, null)).toBe(cache);
  });
  it.each(["auto", "elevenlabs"] as const)(
    "uses ElevenLabs labels for %s and checks compatible legacy entries",
    async (mode) => {
      const { cache, get, set } = makeCacheState();
      const url = "https://example.com/video";
      const scoped = scopeTranscriptCacheForDiarization(cache, mode).store!.transcriptCache;
      const metadata = { diarizationProvider: "elevenlabs", speakerLabels: true };
      const entry = { content: "Speaker 1: Hello", source: "yt-dlp", expired: false, metadata };
      get
        .mockResolvedValueOnce({
          ...entry,
          metadata: { speakerLabels: true, diarizationProvider: "other" },
        })
        .mockResolvedValueOnce(entry);
      expect(await scoped.get({ url })).toEqual(entry);
      expect(get.mock.calls).toEqual([
        [{ url: "summarize-diarize:elevenlabs:" + url }],
        [{ url: "summarize-diarize:auto:" + url }],
      ]);
      await scoped.set({ ...entry, url, service: "youtube", resourceKey: "abc123", ttlMs: 1000 });
      expect(set).toHaveBeenCalledWith(
        expect.objectContaining({ url: "summarize-diarize:elevenlabs:" + url }),
      );
    },
  );
  it("never returns incompatible expired labels as a fallback", async () => {
    const { cache, get } = makeCacheState();
    get.mockResolvedValue({
      content: "Unverified",
      source: "yt-dlp",
      expired: true,
      metadata: { speakerLabels: true },
    });
    const scoped = scopeTranscriptCacheForDiarization(cache, "auto");
    expect(await scoped.store!.transcriptCache.get({ url: "https://example.com" })).toBeNull();
  });
});
