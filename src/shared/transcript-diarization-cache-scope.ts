import type { CacheState } from "../cache.js";
import type { TranscriptCache } from "../content/index.js";
import type { DiarizationMode } from "../flags.js";

export function scopeTranscriptCacheForDiarization(
  cache: CacheState,
  preference: DiarizationMode | null,
): CacheState {
  if (!cache.store || !preference) return cache;
  const base = cache.store.transcriptCache;
  const transcriptCache: TranscriptCache = {
    get: async (args) => {
      let fallback: Awaited<ReturnType<TranscriptCache["get"]>> | null = null;
      // Older releases could write speaker labels under the shared auto scope.
      for (const scope of ["elevenlabs", "auto"]) {
        const cached = await base.get({ ...args, url: `summarize-diarize:${scope}:${args.url}` });
        if (
          cached?.metadata?.speakerLabels !== true ||
          cached.metadata.diarizationProvider !== "elevenlabs"
        ) {
          continue;
        }
        if (!cached.expired) return cached;
        fallback ??= cached;
      }
      return fallback;
    },
    set: async (args) => base.set({ ...args, url: `summarize-diarize:elevenlabs:${args.url}` }),
  };
  return { ...cache, store: { ...cache.store, transcriptCache } };
}
