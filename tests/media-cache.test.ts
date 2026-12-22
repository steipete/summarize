import { mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { assert, beforeEach, describe, expect, it } from "vitest";
import { createMediaCache } from "../src/media-cache.js";

describe("media cache", () => {
  let cacheDir: string;
  beforeEach(async () => {
    cacheDir = await mkdtemp(join(tmpdir(), "summarize-media-cache-"));
    return () => rm(cacheDir, { recursive: true, force: true });
  });

  function openCache(maxBytes = 10 * 1024 * 1024, verify: "size" | "hash" | "none" = "size") {
    return createMediaCache({ path: cacheDir, maxBytes, ttlMs: 60_000, verify });
  }
  it.each(["mp3", "m4a"])(
    "replaces media without leaving unindexed files (%s)",
    async (extension) => {
      const cache = await openCache(5);
      const filePath = join(cacheDir, "source.bin");
      const url = "https://example.com/audio";
      await writeFile(filePath, "old!");
      await cache.put({ url, filePath, filename: "audio.mp3" });
      await writeFile(filePath, "newer");
      const replacement = await cache.put({ url, filePath, filename: `audio.${extension}` });
      assert.isNotNull(replacement);
      expect((await readdir(cacheDir)).sort()).toEqual(
        [basename(replacement.filePath), "index.json"].sort(),
      );
      const cached = await cache.get({ url });
      assert.isNotNull(cached);
      expect(cached.sizeBytes).toBe(5);
      await expect(readFile(cached.filePath, "utf8")).resolves.toBe("newer");
    },
  );

  it("serializes concurrent writes across independent cache instances", async () => {
    const caches = await Promise.all(Array.from({ length: 3 }, () => openCache()));
    const count = 30;
    await Promise.all(
      Array.from({ length: count }, async (_, index) => {
        const tempFile = join(cacheDir, `source-${index}.bin`);
        await writeFile(tempFile, new Uint8Array([index]));
        await caches[index % caches.length].put({
          url: `https://example.com/concurrent-${index}.mp4`,
          filePath: tempFile,
          mediaType: "video/mp4",
          filename: `${index}.mp4`,
        });
      }),
    );

    const index = JSON.parse(await readFile(join(cacheDir, "index.json"), "utf8")) as {
      entries: Record<string, unknown>;
    };
    expect(Object.keys(index.entries)).toHaveLength(count);
    const entries = await Promise.all(
      Array.from({ length: count }, (_, entryIndex) =>
        caches[0].get({ url: `https://example.com/concurrent-${entryIndex}.mp4` }),
      ),
    );
    expect(entries.every(Boolean)).toBe(true);
  });

  it("recovers a stale index lock", async () => {
    const cache = await openCache();
    const lockPath = join(cacheDir, "index.json.lock");
    await writeFile(lockPath, "stale");
    const staleDate = new Date(Date.now() - 10 * 60_000);
    await utimes(lockPath, staleDate, staleDate);
    const tempFile = join(cacheDir, "stale-lock.bin");
    await writeFile(tempFile, new Uint8Array([1, 2, 3]));

    const stored = await cache.put({
      url: "https://example.com/stale-lock.mp4",
      filePath: tempFile,
      mediaType: "video/mp4",
      filename: "stale-lock.mp4",
    });

    expect(stored).not.toBeNull();
    await expect(stat(lockPath)).rejects.toBeDefined();
  });

  it("stores and reuses cached media", async () => {
    const cache = await openCache();
    const tempFile = join(cacheDir, "source.bin");
    const bytes = new Uint8Array([1, 2, 3, 4, 5]);
    await writeFile(tempFile, bytes);

    const stored = await cache.put({
      url: "https://example.com/media.mp4",
      filePath: tempFile,
      mediaType: "video/mp4",
      filename: "media.mp4",
    });
    assert.isNotNull(stored);
    const storedStat = await stat(stored.filePath);
    expect(storedStat.size).toBe(bytes.length);

    const cached = await cache.get({ url: "https://example.com/media.mp4" });
    expect(cached?.filePath).toBe(stored.filePath);
  });

  it("uses .m3u8 for HLS playlist media types without filenames", async () => {
    const cache = await openCache();
    const tempFile = join(cacheDir, "playlist.bin");
    await writeFile(tempFile, "#EXTM3U\n");

    const stored = await cache.put({
      url: "https://example.com/live",
      filePath: tempFile,
      mediaType: "application/vnd.apple.mpegurl",
      filename: null,
    });
    expect(stored?.filePath.endsWith(".m3u8")).toBe(true);
  });

  it("ignores non-http urls and keeps source intact", async () => {
    const cache = await openCache();
    const tempFile = join(cacheDir, "local.bin");
    await writeFile(tempFile, new Uint8Array([1, 2, 3]));

    const stored = await cache.put({
      url: "file:///tmp/local.bin",
      filePath: tempFile,
      mediaType: "video/mp4",
      filename: "local.mp4",
    });
    expect(stored).toBeNull();
    const cached = await cache.get({ url: "file:///tmp/local.bin" });
    expect(cached).toBeNull();
    await expect(stat(tempFile)).resolves.toBeDefined();
  });

  it("evicts least-recently-used entries when max size is exceeded", async () => {
    const cache = await openCache(10);
    const fileA = join(cacheDir, "a.bin");
    const fileB = join(cacheDir, "b.bin");
    await writeFile(fileA, new Uint8Array(8));
    await writeFile(fileB, new Uint8Array(8));

    await cache.put({
      url: "https://example.com/a",
      filePath: fileA,
      mediaType: "audio/mpeg",
      filename: "a.mp3",
    });
    await cache.put({
      url: "https://example.com/b",
      filePath: fileB,
      mediaType: "audio/mpeg",
      filename: "b.mp3",
    });

    const hitA = await cache.get({ url: "https://example.com/a" });
    const hitB = await cache.get({ url: "https://example.com/b" });
    expect(hitA).toBeNull();
    expect(hitB).not.toBeNull();
  });

  it("expires entries when ttl has elapsed", async () => {
    const cache = await openCache(1024 * 1024);
    const tempFile = join(cacheDir, "expired.bin");
    await writeFile(tempFile, new Uint8Array([7, 7, 7, 7]));

    const stored = await cache.put({
      url: "https://example.com/expired",
      filePath: tempFile,
      mediaType: "audio/mpeg",
      filename: "expired.mp3",
    });
    assert.isNotNull(stored);

    const indexPath = join(cacheDir, "index.json");
    const raw = await readFile(indexPath, "utf8");
    const parsed = JSON.parse(raw) as {
      entries?: Record<string, { expiresAtMs?: number | null }>;
    };
    const entries = parsed.entries ?? {};
    for (const entry of Object.values(entries)) {
      entry.expiresAtMs = Date.now() - 1;
    }
    await writeFile(indexPath, JSON.stringify({ version: 1, entries }));

    const cached = await cache.get({ url: "https://example.com/expired" });
    expect(cached).toBeNull();
    await expect(stat(stored.filePath)).rejects.toBeDefined();
    const pruned = JSON.parse(await readFile(indexPath, "utf8")) as {
      entries?: Record<string, unknown>;
    };
    expect(pruned.entries).toEqual({});
  });

  it("skips caching when file exceeds max size", async () => {
    const cache = await openCache(4);
    const tempFile = join(cacheDir, "big.bin");
    await writeFile(tempFile, new Uint8Array([1, 2, 3, 4, 5]));

    const stored = await cache.put({
      url: "https://example.com/big",
      filePath: tempFile,
      mediaType: "video/mp4",
      filename: "big.mp4",
    });
    expect(stored).toBeNull();
    await expect(stat(tempFile)).resolves.toBeDefined();
  });

  it.each([
    { verify: "size", replacement: "xx" },
    { verify: "hash", replacement: "xyz" },
  ] as const)("evicts a $verify mismatch from disk and index", async ({ verify, replacement }) => {
    const cache = await openCache(1024 * 1024, verify);
    const filePath = join(cacheDir, "source.bin");
    const url = "https://example.com/audio";
    await writeFile(filePath, "abc");
    const stored = await cache.put({
      url,
      filePath,
      mediaType: "audio/mpeg",
      filename: "audio.mp3",
    });
    assert.isNotNull(stored);
    await writeFile(stored.filePath, replacement);
    expect(await cache.get({ url })).toBeNull();
    await expect(stat(stored.filePath)).rejects.toMatchObject({ code: "ENOENT" });
    expect(JSON.parse(await readFile(join(cacheDir, "index.json"), "utf8")).entries).toEqual({});
  });

  it("updates metadata when verify is none", async () => {
    const cache = await openCache(1024 * 1024, "none");
    const tempFile = join(cacheDir, "none.bin");
    await writeFile(tempFile, new Uint8Array([4, 4, 4]));

    const stored = await cache.put({
      url: "https://example.com/none",
      filePath: tempFile,
      mediaType: "video/mp4",
      filename: "none.mp4",
    });
    assert.isNotNull(stored);

    await writeFile(stored.filePath, new Uint8Array([4, 4, 4, 4, 4]));
    const cached = await cache.get({ url: "https://example.com/none" });
    expect(cached).not.toBeNull();
    expect(cached?.sizeBytes).toBe(5);

    const indexRaw = await readFile(join(cacheDir, "index.json"), "utf8");
    expect(indexRaw).toContain('"sizeBytes":5');
  });

  it("recovers from a corrupted index", async () => {
    await writeFile(join(cacheDir, "index.json"), "{nope");
    const cache = await openCache(1024 * 1024);
    const tempFile = join(cacheDir, "recover.bin");
    await writeFile(tempFile, new Uint8Array([6, 6, 6]));

    const stored = await cache.put({
      url: "https://example.com/recover",
      filePath: tempFile,
      mediaType: "video/mp4",
      filename: "recover.mp4",
    });
    expect(stored).not.toBeNull();
    const cached = await cache.get({ url: "https://example.com/recover" });
    expect(cached?.filePath).toBe(stored?.filePath);
  });
});
