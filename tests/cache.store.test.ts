import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readTranscriptCache } from "../packages/core/src/content/transcript/cache.js";
import { buildTranscriptCacheKey, createCacheStore } from "../src/cache.js";

const tempDirs: string[] = [];
const createCacheTestDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "summarize-cache-"));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("cache store", () => {
  it("waits for a first-open database lock before enabling WAL", async () => {
    const root = createCacheTestDir();
    const path = join(root, "cache.sqlite");
    const holder = spawn(
      process.execPath,
      [
        "--no-warnings",
        "--input-type=module",
        "--eval",
        `
          import { DatabaseSync } from "node:sqlite";
          const db = new DatabaseSync(process.argv[1]);
          db.exec("CREATE TABLE holder (id INTEGER)");
          db.exec("BEGIN EXCLUSIVE");
          process.stdout.write("locked\\n");
          setTimeout(() => {
            db.exec("COMMIT");
            db.close();
          }, 300);
        `,
        path,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    const holderExit = new Promise<void>((resolve, reject) => {
      holder.on("error", reject);
      holder.on("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`lock holder exited with code ${String(code)}`));
      });
    });
    await new Promise<void>((resolve, reject) => {
      let output = "";
      holder.on("error", reject);
      holder.stdout.on("data", (chunk) => {
        output += chunk.toString();
        if (output.includes("locked")) resolve();
      });
      holder.on("close", (code) => {
        if (!output.includes("locked")) {
          reject(new Error(`lock holder exited before acquiring the lock (${String(code)})`));
        }
      });
    });

    const store = await createCacheStore({ path, maxBytes: 1024 * 1024 });
    store.close();
    await holderExit;
  });

  it("round-trips text entries", async () => {
    const root = createCacheTestDir();
    const path = join(root, "cache.sqlite");
    const store = await createCacheStore({ path, maxBytes: 1024 * 1024 });

    store.setText("summary", "key", "value", null);
    expect(store.getText("summary", "key")).toBe("value");

    store.close();
  });

  it("round-trips json entries and returns null for invalid json", async () => {
    const root = createCacheTestDir();
    const path = join(root, "cache.sqlite");
    const store = await createCacheStore({ path, maxBytes: 1024 * 1024 });

    store.setJson("summary", "good", { ok: true }, null);
    expect(store.getJson<{ ok: boolean }>("summary", "good")).toEqual({ ok: true });

    store.setText("summary", "bad", "{", null);
    expect(store.getJson("summary", "bad")).toBeNull();

    store.close();
  });

  it("expires entries based on ttl", async () => {
    const root = createCacheTestDir();
    const path = join(root, "cache.sqlite");
    const store = await createCacheStore({ path, maxBytes: 1024 * 1024 });

    store.setText("summary", "soon", "value", -10);
    expect(store.getText("summary", "soon")).toBeNull();

    store.close();
  });

  it("evicts oldest entries when size cap exceeded", async () => {
    const root = createCacheTestDir();
    const path = join(root, "cache.sqlite");
    const store = await createCacheStore({ path, maxBytes: 60 });

    store.setText("summary", "old", "a".repeat(50), null);
    store.setText("summary", "new", "b".repeat(50), null);

    expect(store.getText("summary", "old")).toBeNull();
    expect(store.getText("summary", "new")).toBe("b".repeat(50));

    store.close();
  });

  it("cleans slide artifacts when entries expire, evict, or clear", async () => {
    const root = createCacheTestDir();
    const path = join(root, "cache.sqlite");
    const slidesDir = join(root, "slides");
    mkdirSync(slidesDir);

    const makeSlidesPayload = (name: string) => {
      const imagePath = join(slidesDir, `${name}.png`);
      writeFileSync(imagePath, "png");
      writeFileSync(join(slidesDir, "slides.json"), "{}");
      return {
        slidesDir,
        slides: [{ index: 1, timestamp: 0, imagePath }],
        imagePath,
      };
    };

    const store = await createCacheStore({ path, maxBytes: 260 });

    const expired = makeSlidesPayload("expired");
    store.setJson("slides", "expired", expired, -1);
    store.setText("summary", "trigger-expiry-sweep", "x", null);
    expect(existsSync(expired.imagePath)).toBe(false);

    const evicted = makeSlidesPayload("evicted");
    store.setJson("slides", "evicted", evicted, null);
    store.setText("summary", "large", "x".repeat(500), null);
    expect(existsSync(evicted.imagePath)).toBe(false);

    const cleared = makeSlidesPayload("cleared");
    store.setJson("slides", "cleared", cleared, null);
    store.clear();
    expect(existsSync(cleared.imagePath)).toBe(false);

    store.close();
  });

  it("keeps slide artifacts that are still referenced by another cache row", async () => {
    const now = 1_700_000_000_000;
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const root = createCacheTestDir();
    const path = join(root, "cache.sqlite");
    const slidesDir = join(root, "slides");
    mkdirSync(slidesDir);
    const imagePath = join(slidesDir, "slide_0001_0.00s.png");
    writeFileSync(imagePath, "png");
    writeFileSync(join(slidesDir, "slides.json"), "{}");

    for (const path of [imagePath, join(slidesDir, "slides.json")]) {
      utimesSync(path, new Date(now), new Date(now));
    }

    const store = await createCacheStore({ path, maxBytes: 100_000 });
    const payload = {
      slidesDir,
      slides: [{ index: 1, timestamp: 0, imagePath: "slide_0001_0.00s.png" }],
    };
    store.setJson("slides", "new-settings", payload, null);
    store.setJson("slides", "old-settings", payload, 10);
    clock.mockReturnValue(now + 1000);
    store.setText("summary", "trigger-expiry-sweep", "x", null);

    expect(existsSync(imagePath)).toBe(true);
    expect(existsSync(join(slidesDir, "slides.json"))).toBe(true);

    store.clear();
    expect(existsSync(imagePath)).toBe(false);
    store.close();
  });

  it("preserves newer slide artifacts from an active extraction using the same directory", async () => {
    const now = 1_700_000_000_000;
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const root = createCacheTestDir();
    const path = join(root, "cache.sqlite");
    const slidesDir = join(root, "slides");
    mkdirSync(slidesDir);
    const imagePath = join(slidesDir, "slide_0001_0.00s.png");
    const jsonPath = join(slidesDir, "slides.json");
    writeFileSync(imagePath, "old");
    writeFileSync(jsonPath, "old");

    for (const path of [imagePath, jsonPath]) {
      utimesSync(path, new Date(now), new Date(now));
    }

    const store = await createCacheStore({ path, maxBytes: 100_000 });
    const payload = {
      slidesDir,
      slides: [{ index: 1, timestamp: 0, imagePath: "slide_0001_0.00s.png" }],
    };
    store.setJson("slides", "old-settings", payload, 10);
    writeFileSync(imagePath, "active");
    writeFileSync(jsonPath, "active");
    for (const path of [imagePath, jsonPath]) {
      utimesSync(path, new Date(now + 2000), new Date(now + 2000));
    }
    clock.mockReturnValue(now + 4000);
    store.setText("summary", "trigger-expiry-sweep", "x", null);

    expect(existsSync(imagePath)).toBe(true);
    expect(existsSync(jsonPath)).toBe(true);

    store.close();
  });

  it("returns an expired transcript once for revalidation and deletes the row", async () => {
    const store = await createCacheStore({
      path: join(createCacheTestDir(), "cache.sqlite"),
      maxBytes: 1024,
    });
    const url = "https://example.com/video";
    try {
      store.setJson(
        "transcript",
        buildTranscriptCacheKey({ url, namespace: null }),
        { content: "stale" },
        -1,
      );
      expect(await store.transcriptCache.get({ url })).toMatchObject({
        content: "stale",
        expired: true,
      });
      expect(await store.transcriptCache.get({ url })).toBeNull();
    } finally {
      store.close();
    }
  });

  it("namespaces transcript cache by namespace", async () => {
    const root = createCacheTestDir();
    const path = join(root, "cache.sqlite");
    const store = await createCacheStore({
      path,
      maxBytes: 1024 * 1024,
      transcriptNamespace: "yt:web",
    });

    await store.transcriptCache.set({
      url: "https://example.com/video",
      service: "youtube",
      resourceKey: "abc123",
      ttlMs: 1000,
      content: "hello",
      source: "youtubei",
      metadata: null,
    });

    const hit = await store.transcriptCache.get({ url: "https://example.com/video" });
    store.close();

    const otherStore = await createCacheStore({
      path,
      maxBytes: 1024 * 1024,
      transcriptNamespace: "yt:yt-dlp",
    });
    const miss = await otherStore.transcriptCache.get({ url: "https://example.com/video" });

    expect(hit?.content).toBe("hello");
    expect(hit?.resourceKey).toBe("abc123");
    expect(miss).toBeNull();

    otherStore.close();
  });

  it("keys local transcript cache writes by file mtime", async () => {
    const root = createCacheTestDir();
    const path = join(root, "cache.sqlite");
    const store = await createCacheStore({ path, maxBytes: 1024 * 1024 });
    const url = "file:///tmp/audio.opus";

    await store.transcriptCache.set({
      url,
      service: "generic",
      resourceKey: null,
      ttlMs: 1000,
      content: "cached transcript",
      source: "yt-dlp",
      metadata: null,
      fileMtime: 1234,
    });

    const hit = await store.transcriptCache.get({ url, fileMtime: 1234 });
    const staleFile = await store.transcriptCache.get({ url, fileMtime: 5678 });
    const noMtime = await store.transcriptCache.get({ url });

    expect(hit?.content).toBe("cached transcript");
    expect(staleFile).toBeNull();
    expect(noMtime).toBeNull();

    store.close();
  });

  it.each(["embedded", "youtube-media"] as const)(
    "preserves %s transcript sources through SQLite and core cache reads",
    async (source) => {
      const root = createCacheTestDir();
      const store = await createCacheStore({
        path: join(root, "cache.sqlite"),
        maxBytes: 1024 * 1024,
      });
      const url = "https://example.com/video";
      try {
        await store.transcriptCache.set({
          url,
          service: "generic",
          resourceKey: null,
          ttlMs: 60_000,
          content: "Cached transcript",
          source,
          metadata: null,
        });
        expect((await store.transcriptCache.get({ url }))?.source).toBe(source);
        const result = await readTranscriptCache({
          url,
          cacheMode: "default",
          transcriptCache: store.transcriptCache,
        });
        expect(result.resolution).toMatchObject({ text: "Cached transcript", source });
        expect(result.diagnostics).toMatchObject({
          cacheStatus: "hit",
          provider: source,
          attemptedProviders: [source],
        });
      } finally {
        store.close();
      }
    },
  );

  it("transcript cache normalizes unknown sources and handles bad payloads", async () => {
    const root = createCacheTestDir();
    const path = join(root, "cache.sqlite");
    const store = await createCacheStore({
      path,
      maxBytes: 1024 * 1024,
      transcriptNamespace: "yt:web",
    });

    const url = "https://example.com/video";
    const key = buildTranscriptCacheKey({ url, namespace: "yt:web" });

    store.setJson(
      "transcript",
      key,
      {
        content: "hello",
        source: "definitely-not-a-real-source",
        metadata: null,
      },
      null,
    );

    const normalized = await store.transcriptCache.get({ url });
    expect(normalized?.content).toBe("hello");
    expect(normalized?.source).toBeNull();
    expect(normalized?.expired).toBe(false);

    store.setText("transcript", key, "{", null);
    const badPayload = await store.transcriptCache.get({ url });
    expect(badPayload?.content).toBeNull();
    expect(badPayload?.source).toBeNull();

    store.clear();
    expect(await store.transcriptCache.get({ url })).toBeNull();

    store.close();
  });
});
