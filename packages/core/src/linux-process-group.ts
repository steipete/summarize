import { opendir, readFile } from "node:fs/promises";
import { join } from "node:path";

// kill(-pgid, 0) can keep succeeding indefinitely if PID 1 in a container
// does not reap orphaned workers. Only conclude that a group is done when
// we actually find its zombies and no live members.
export async function onlyZombieWorkers(group: number, root = "/proc"): Promise<boolean> {
  let found = false;
  const entries = await opendir(root);
  for await (const entry of entries) {
    if (!/^\d+$/.test(entry.name)) continue;
    const stat = await readFile(join(root, entry.name, "stat"), "utf8").catch(() => null);
    if (!stat) continue;
    // The parenthesized comm field can itself contain spaces and parentheses.
    const [state, , pgid] = stat.slice(stat.lastIndexOf(")") + 2).split(" ", 3);
    if (Number(pgid) !== group) continue;
    if (state !== "Z") return false;
    found = true;
  }
  return found;
}
