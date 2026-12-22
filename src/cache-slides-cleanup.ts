import { rmSync, statSync } from "node:fs";
import { isAbsolute, join, resolve as resolvePath, sep as pathSep } from "node:path";
import { parseCacheJson } from "@steipete/summarize-core/runtime";

function normalizeAbsolutePath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return resolvePath(trimmed);
}

export function cleanupSlidesPayload(
  raw: string,
  options?: { preservePaths?: Set<string>; preserveNewerThanMs?: number | null },
) {
  const paths = collectSlidesPayloadArtifactPaths(raw);
  const shouldPreserveNewer = (target: string) => {
    const threshold = options?.preserveNewerThanMs;
    if (typeof threshold !== "number" || !Number.isFinite(threshold)) return false;
    try {
      return statSync(target).mtimeMs > threshold + 10;
    } catch {
      return false;
    }
  };
  for (const target of paths) {
    if (options?.preservePaths?.has(target) || shouldPreserveNewer(target)) continue;
    try {
      rmSync(target, { force: true });
    } catch {
      // A locked image should not prevent eviction of the other artifacts.
    }
  }
}

export function collectSlidesPayloadArtifactPaths(raw: string): string[] {
  const payload = parseCacheJson<{ slidesDir?: unknown; slides?: Array<{ imagePath?: unknown }> }>(
    raw,
  );
  const slidesDir = normalizeAbsolutePath(payload?.slidesDir);
  if (!slidesDir) return [];
  const slides = Array.isArray(payload?.slides) ? payload.slides : [];
  const dirPrefix = slidesDir.endsWith(pathSep) ? slidesDir : `${slidesDir}${pathSep}`;
  const paths = new Set<string>();
  for (const slide of slides) {
    const imagePath =
      typeof slide?.imagePath === "string" && !isAbsolute(slide.imagePath)
        ? normalizeAbsolutePath(join(slidesDir, slide.imagePath))
        : normalizeAbsolutePath(slide?.imagePath);
    if (!imagePath) continue;
    if (!imagePath.startsWith(dirPrefix)) continue;
    paths.add(imagePath);
  }
  paths.add(join(slidesDir, "slides.json"));
  return Array.from(paths);
}
