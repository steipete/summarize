import type { ProviderResult } from "../../types.js";
import type { AppleEpisodeIdentity } from "./apple-rss.js";
import type { PodcastFlowContext } from "./flow-context.js";
import { joinNotes } from "./results.js";
import { tryFetchTranscriptFromFeedXml } from "./rss-transcript.js";

export async function fetchFeedTranscript(
  flow: PodcastFlowContext,
  feedXml: string,
  episodeTitle: string | null,
  metadata: Record<string, unknown>,
  options?: { successNote?: string; appleEpisode?: AppleEpisodeIdentity },
): Promise<ProviderResult | null> {
  if (!/podcast:transcript/i.test(feedXml)) return null;
  flow.pushOnce("podcastTranscript");
  const transcript = await tryFetchTranscriptFromFeedXml({
    fetchImpl: flow.options.fetch,
    feedXml,
    episodeTitle,
    appleEpisode: options?.appleEpisode,
    notes: flow.notes,
  });
  if (!transcript) return null;
  if (options?.successNote) flow.notes.push(options.successNote);
  return {
    text: transcript.text,
    source: "podcastTranscript",
    segments: flow.options.transcriptTimestamps ? (transcript.segments ?? null) : null,
    attemptedProviders: flow.attemptedProviders,
    notes: joinNotes(flow.notes),
    metadata: {
      provider: "podcast",
      ...metadata,
      ...(transcript.episodeMatch ? { episodeMatch: transcript.episodeMatch } : {}),
      transcriptUrl: transcript.transcriptUrl,
      transcriptType: transcript.transcriptType,
    },
  };
}
