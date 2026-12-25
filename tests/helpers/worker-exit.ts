import { readFile } from "node:fs/promises";
import { expect, vi } from "vitest";

export async function expectWorkerStopped(pid: number): Promise<void> {
  expect(pid).toBeGreaterThan(1);
  await vi.waitFor(async () => {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") return;
      throw error;
    }
    // Minimal container init processes can leave a dead worker unreaped.
    if (process.platform === "linux") {
      const stat = await readFile(`/proc/${pid}/stat`, "utf8");
      if (stat.slice(stat.lastIndexOf(")") + 2).startsWith("Z ")) return;
    }
    throw new Error(`Worker ${pid} is still alive`);
  });
}
