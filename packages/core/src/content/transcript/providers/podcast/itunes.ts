import { isRecord } from "../../utils.js";
import type { AppleEpisodeIdentity } from "./apple-rss.js";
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

type ApplePodcastEpisode = AppleEpisodeIdentity & {
  episodeUrl: string;
  feedUrl: string | null;
  fileExtension: string | null;
  durationSeconds: number | null;
  episodeTitle: string | null;
};

export async function resolveApplePodcastEpisodeFromItunesLookup({
  fetchImpl,
  showId,
  episodeId,
}: {
  fetchImpl: typeof fetch;
  showId: string;
  episodeId: string | null;
}): Promise<ApplePodcastEpisode | null> {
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

  const requested = episodes.filter((record) => String(record.trackId ?? "") === episodeId);
  if (episodeId !== null && requested.length !== 1) return null;
  const releaseTime = (record: Record<string, unknown>) => {
    const time = Date.parse(String(record.releaseDate ?? ""));
    return Number.isNaN(time) ? -Infinity : time;
  };
  const chosen =
    requested[0] ??
    episodes.reduce((best, entry) => (releaseTime(entry) > releaseTime(best) ? entry : best));
  const enclosureUrl = getRecordString(chosen, "episodeUrl")?.trim();
  const episodeUrl = enclosureUrl || getRecordString(chosen, "previewUrl")?.trim();
  if (!episodeUrl || !/^https?:\/\//i.test(episodeUrl)) return null;
  // A shortened feed may contain just one of several identically titled episodes.
  const episodeTitle = getRecordString(chosen, "trackName")?.trim() || null;
  const title = normalizeLooseTitle(episodeTitle ?? "");
  const guid = getRecordString(chosen, "episodeGuid")?.trim();
  const otherGuids = new Set<string>();
  const otherEnclosures = new Set<string>();
  let ambiguousTitle = false;
  for (const record of episodes) {
    if (record === chosen) continue;
    const otherGuid = getRecordString(record, "episodeGuid")?.trim();
    if (otherGuid) otherGuids.add(otherGuid);
    const otherAudio = getRecordString(record, "episodeUrl")?.trim();
    if (otherAudio) otherEnclosures.add(otherAudio);
    if (title && normalizeLooseTitle(getRecordString(record, "trackName") ?? "") === title) {
      ambiguousTitle = true;
    }
  }
  const extension = getRecordString(chosen, "episodeFileExtension")?.trim();
  return {
    episodeUrl,
    ...(enclosureUrl ? { enclosureUrl } : {}),
    feedUrl,
    fileExtension: extension ? extension.replace(/^\./, "") : null,
    durationSeconds: durationInSeconds(chosen.trackTimeMillis),
    episodeTitle,
    ...(ambiguousTitle ? { ambiguousTitle } : {}),
    ...(otherEnclosures.size ? { otherEnclosures } : {}),
    ...(otherGuids.size ? { otherGuids } : {}),
    ...(guid ? { episodeGuid: guid } : {}),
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
