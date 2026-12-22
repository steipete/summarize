import { isRecord } from "../../utils.js";
import { ITUNES_LOOKUP_URL, ITUNES_SEARCH_URL, TRANSCRIPTION_TIMEOUT_MS } from "./constants.js";
import { getRecordString, durationInSeconds } from "./json.js";
import { normalizeLooseTitle } from "./rss-feed.js";

async function fetchItunesResults(
  fetchImpl: typeof fetch,
  endpoint: string,
  params: Record<string, string>,
) {
  const res = await fetchImpl(`${endpoint}?${new URLSearchParams(params)}`, {
    redirect: "follow",
    signal: AbortSignal.timeout(TRANSCRIPTION_TIMEOUT_MS),
    headers: { accept: "application/json" },
  });
  if (!res.ok) return [];
  const payload: unknown = await res.json();
  return isRecord(payload) && Array.isArray(payload.results)
    ? payload.results.filter(isRecord)
    : [];
}

export async function resolveApplePodcastEpisodeFromItunesLookup({
  fetchImpl,
  showId,
  episodeId,
}: {
  fetchImpl: typeof fetch;
  showId: string;
  episodeId: string | null;
}): Promise<{
  episodeUrl: string;
  feedUrl: string | null;
  fileExtension: string | null;
  durationSeconds: number | null;
  episodeTitle: string | null;
} | null> {
  const results = await fetchItunesResults(fetchImpl, ITUNES_LOOKUP_URL, {
    id: showId,
    entity: "podcastEpisode",
    limit: "200",
  });

  const show = results.find(
    (record) => record.wrapperType === "track" && record.kind === "podcast",
  );
  const feedUrl = getRecordString(show, "feedUrl")?.trim() || null;
  const episodes = results.filter((record) => record.wrapperType === "podcastEpisode");
  if (episodes.length === 0) return null;

  // Prefer the requested episode. Missing or stale IDs fall back to the newest dated entry.
  const requested = episodeId
    ? episodes.find((record) => String(record.trackId ?? "") === episodeId)
    : null;
  const releaseTime = (record: Record<string, unknown>) => {
    const time = Date.parse(String(record.releaseDate ?? ""));
    return Number.isNaN(time) ? -Infinity : time;
  };
  const chosen =
    requested ??
    episodes.reduce((best, entry) => (releaseTime(entry) > releaseTime(best) ? entry : best));
  const episodeUrl = (
    getRecordString(chosen, "episodeUrl") ?? getRecordString(chosen, "previewUrl")
  )?.trim();
  if (!episodeUrl || !/^https?:\/\//i.test(episodeUrl)) return null;
  const extension = getRecordString(chosen, "episodeFileExtension")?.trim();
  return {
    episodeUrl,
    feedUrl,
    fileExtension: extension ? extension.replace(/^\./, "") : null,
    durationSeconds: durationInSeconds(chosen.trackTimeMillis),
    episodeTitle: getRecordString(chosen, "trackName")?.trim() || null,
  };
}

export async function resolvePodcastFeedUrlFromItunesSearch(
  fetchImpl: typeof fetch,
  showTitle: string,
): Promise<string | null> {
  const results = await fetchItunesResults(fetchImpl, ITUNES_SEARCH_URL, {
    term: showTitle,
    media: "podcast",
    entity: "podcast",
    limit: "10",
  });
  if (results.length === 0) return null;

  const normalizedTarget = normalizeLooseTitle(showTitle);
  const exact = results.find(
    (r) =>
      normalizedTarget && normalizeLooseTitle(String(r.collectionName ?? "")) === normalizedTarget,
  );
  const best = exact ?? results[0];
  const feedUrl = typeof best?.feedUrl === "string" ? best.feedUrl.trim() : "";
  return feedUrl && /^https?:\/\//i.test(feedUrl) ? feedUrl : null;
}

export async function resolvePodcastEpisodeFromItunesSearch(
  fetchImpl: typeof fetch,
  showTitle: string,
  episodeTitle: string,
): Promise<{ episodeUrl: string; durationSeconds: number | null; episodeTitle: string } | null> {
  const results = await fetchItunesResults(fetchImpl, ITUNES_SEARCH_URL, {
    term: `${showTitle} ${episodeTitle}`,
    media: "podcast",
    entity: "podcastEpisode",
    limit: "25",
  });
  if (results.length === 0) return null;

  const normalizedShow = normalizeLooseTitle(showTitle);
  const normalizedEpisode = normalizeLooseTitle(episodeTitle);

  const candidates = results.flatMap((record) => {
    const title = getRecordString(record, "trackName");
    const episodeUrl = getRecordString(record, "episodeUrl");
    if (!title || !episodeUrl) return [];
    return [
      {
        title,
        episodeUrl,
        collection: getRecordString(record, "collectionName"),
        durationSeconds: durationInSeconds(record.trackTimeMillis),
      },
    ];
  });
  if (candidates.length === 0) return null;

  const exact = candidates.find(
    (entry) =>
      normalizedEpisode &&
      normalizedShow &&
      normalizeLooseTitle(entry.title) === normalizedEpisode &&
      normalizeLooseTitle(entry.collection ?? "") === normalizedShow,
  );
  const exactEpisode = candidates.find(
    (entry) => normalizedEpisode && normalizeLooseTitle(entry.title) === normalizedEpisode,
  );
  const best = exact ?? exactEpisode ?? candidates[0];

  return {
    episodeUrl: best.episodeUrl,
    durationSeconds: best.durationSeconds,
    episodeTitle: best.title,
  };
}
