import { apifyYoutubeCacheTag } from "@steipete/summarize-core/content";

/** The daemon always runs `--youtube auto`; a custom Apify Actor gets its own cache namespace. */
export function daemonTranscriptNamespace(env: Record<string, string | undefined>): string {
  const tag = apifyYoutubeCacheTag(env);
  return tag ? `yt:auto:${tag}` : "yt:auto";
}
