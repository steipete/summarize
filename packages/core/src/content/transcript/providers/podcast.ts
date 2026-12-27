import { extractXiaoyuzhouEpisodeId } from "../../link-preview/content/podcast-utils.js";
import { extractApplePodcastIds, isDirectMediaUrl } from "../../url.js";
import { resolveTranscriptionConfig } from "../transcription-config.js";
import type { ProviderContext, ProviderFetchOptions, ProviderResult } from "../types.js";
import {
  fetchAppleTranscriptFromEmbeddedHtml,
  fetchAppleTranscriptFromItunesLookup,
} from "./podcast/apple-flow.js";
import { FEED_HINT_URL_PATTERN, PODCAST_PLATFORM_HOST_PATTERN } from "./podcast/constants.js";
import type { PodcastFlowContext } from "./podcast/flow-context.js";
import {
  type TranscribeRequest,
  type TranscriptionResult,
  transcribeMediaUrl,
} from "./podcast/media.js";
import {
  buildNoTranscriptResult,
  tryFeedEnclosureTranscript,
  tryOgAudioTranscript,
  tryPodcastTranscriptFromFeed,
  tryPodcastYtDlpTranscript,
} from "./podcast/provider-flow.js";
import { looksLikeRssOrAtomFeed } from "./podcast/rss-feed.js";
import { fetchSpotifyTranscript } from "./podcast/spotify-flow.js";
import { fetchXiaoyuzhouTranscript } from "./podcast/xiaoyuzhou.js";
import { createTranscriptResourceFetch } from "./resource-fetch.js";
import {
  buildMissingTranscriptionProviderResult,
  resolveTranscriptProviderCapabilities,
} from "./transcription-capability.js";

export const canHandle = ({ url, html }: ProviderContext): boolean => {
  // Direct media belongs to the generic provider even when the filename contains “podcast”.
  if (isDirectMediaUrl(url)) return false;
  return (
    (typeof html === "string" && looksLikeRssOrAtomFeed(html)) ||
    Boolean(extractXiaoyuzhouEpisodeId(url)) ||
    PODCAST_PLATFORM_HOST_PATTERN.test(url) ||
    FEED_HINT_URL_PATTERN.test(url)
  );
};

export const fetchTranscript = async (
  context: ProviderContext,
  options: ProviderFetchOptions,
): Promise<ProviderResult> => {
  const attemptedProviders: ProviderResult["attemptedProviders"] = [];
  const notes: string[] = [];
  const transcription = resolveTranscriptionConfig(options);

  const pushOnce = (provider: ProviderResult["attemptedProviders"][number]) => {
    if (!attemptedProviders.includes(provider)) attemptedProviders.push(provider);
  };

  const transcriptionCapabilities = await resolveTranscriptProviderCapabilities({
    transcription,
    ytDlpPath: options.ytDlpPath,
  });

  const ensureTranscriptionProvider = (): ProviderResult | null => {
    return !transcriptionCapabilities.canTranscribe
      ? buildMissingTranscriptionProviderResult({
          attemptedProviders,
          notes,
          metadata: { provider: "podcast", reason: "missing_transcription_keys" },
        })
      : null;
  };

  const progress = {
    url: context.url,
    service: "podcast" as const,
    onProgress: options.onProgress ?? null,
  };

  const fetchResource = createTranscriptResourceFetch(options.fetch);
  const transcribe = ({
    fetchImpl = fetchResource,
    ...request
  }: TranscribeRequest): Promise<TranscriptionResult> =>
    transcribeMediaUrl({
      fetchImpl,
      transcription,
      notes,
      progress,
      ...request,
    });

  const flow: PodcastFlowContext = {
    context,
    options,
    fetchResource,
    transcription,
    feedHtml:
      typeof context.html === "string" && !extractApplePodcastIds(context.url)?.episodeId
        ? context.html
        : null,
    attemptedProviders,
    notes,
    pushOnce,
    ensureTranscriptionProvider,
    transcribe,
  };

  for (const fetchFromSource of [
    tryPodcastTranscriptFromFeed,
    fetchXiaoyuzhouTranscript,
    fetchSpotifyTranscript,
    fetchAppleTranscriptFromItunesLookup,
    fetchAppleTranscriptFromEmbeddedHtml,
    tryFeedEnclosureTranscript,
    tryOgAudioTranscript,
    tryPodcastYtDlpTranscript,
  ]) {
    const result = await fetchFromSource(flow);
    if (result) return result;
  }

  return buildNoTranscriptResult(flow);
};
