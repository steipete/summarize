import { type FileHandle, lstat, open, unlink } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const STALE_MS = 5 * 60_000;

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

export async function lstatIfPresent(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if (hasCode(error, "ENOENT")) return null;
    throw error;
  }
}

export async function acquireFileLock(
  path: string,
  options: { retryMs: number; heartbeatMs?: number; timeout?: { ms: number; message: string } },
) {
  const lockPath = `${path}.lock`;
  const deadline = options.timeout ? Date.now() + options.timeout.ms : Infinity;
  for (;;) {
    let handle: FileHandle;
    try {
      handle = await open(lockPath, "wx", 0o600);
    } catch (error) {
      if (!hasCode(error, "EEXIST")) throw error;
      const info = await lstatIfPresent(lockPath);
      if (info?.isFile() && Date.now() - info.mtimeMs > STALE_MS) {
        await unlink(lockPath).catch((cause: unknown) => {
          if (!hasCode(cause, "ENOENT")) throw cause;
        });
        continue;
      }
      if (options.timeout && Date.now() >= deadline) throw new Error(options.timeout.message);
      await delay(options.retryMs);
      continue;
    }

    const identity = await handle.stat().catch(async (error: unknown) => {
      await handle.close();
      throw error;
    });
    const release = async () => {
      await handle.close();
      // A stale lock may already have been replaced by a new writer.
      const current = await lstatIfPresent(lockPath);
      if (current?.dev === identity.dev && current.ino === identity.ino) await unlink(lockPath);
    };
    try {
      await handle.writeFile(`${process.pid}\n`, "utf8");
    } catch (error) {
      await release();
      throw error;
    }
    if (!options.heartbeatMs) return release;
    const heartbeat = setInterval(() => {
      const now = new Date();
      // A tick can overlap release. The descriptor always refers to our own lock.
      void handle.utimes(now, now).catch(() => {});
    }, options.heartbeatMs);
    heartbeat.unref();
    return () => {
      clearInterval(heartbeat);
      return release();
    };
  }
}
