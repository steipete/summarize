import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { acquireFileLock } from "../src/shared/file-lock.js";

it("does not release a replacement writer's lock", async () => {
  const dir = await mkdtemp(join(tmpdir(), "summarize-file-lock-"));
  const file = join(dir, "index");
  const lock = `${file}.lock`;
  try {
    const release = await acquireFileLock(file, { retryMs: 10, heartbeatMs: 30_000 });
    try {
      expect(await readFile(lock, "utf8")).toBe(`${process.pid}\n`);
      await rename(lock, join(dir, "previous"));
      await writeFile(lock, "replacement");
    } finally {
      await release();
    }
    expect(await readFile(lock, "utf8")).toBe("replacement");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("leaves a busy lock intact when the caller's deadline expires", async () => {
  const dir = await mkdtemp(join(tmpdir(), "summarize-file-lock-"));
  const file = join(dir, "config");
  try {
    await writeFile(`${file}.lock`, "busy");
    await expect(
      acquireFileLock(file, { retryMs: 10, timeout: { ms: 0, message: "Config busy" } }),
    ).rejects.toThrow("Config busy");
    expect(await readFile(`${file}.lock`, "utf8")).toBe("busy");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
