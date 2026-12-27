import { walkXml } from "../../../html-document.js";
import { normalizeLooseTitle, parsePodcastDuration } from "./rss-feed.js";

export type AppleEpisodeIdentity = {
  episodeGuid?: string;
  enclosureUrl?: string;
  otherGuids?: ReadonlySet<string>;
  otherEnclosures?: ReadonlySet<string>;
  ambiguousTitle?: boolean;
};

export type TranscriptCandidate = { url: string; type: string | null };

type Item = {
  title: string;
  duration: string;
  guid: string;
  guidCount: number;
  matchesGuid: boolean;
  matchesAudio: boolean;
  audioConflict?: "sibling" | "different";
  enclosureUrl?: string;
  tracks: TranscriptCandidate[];
};

export type AppleRssMatch = ReturnType<typeof selectAppleRssEpisode>;

export function selectAppleRssEpisode(xml: string, title: string, episode: AppleEpisodeIdentity) {
  if (episode.episodeGuid && episode.otherGuids?.has(episode.episodeGuid)) return null;
  const normalizedTitle = normalizeLooseTitle(title);
  const target = episode.ambiguousTitle ? "" : normalizedTitle;
  let item: Item | null = null;
  // Count all matches, including items without a transcript. A later item can
  // invalidate an earlier match, so defer the network request until the end.
  const byGuid: Item[] = [];
  const guidCounts = new Map<string, number>();
  let similarGuid = false;
  let malformedIdentity = false;
  let sawTitle = false;
  let channels = 0;
  let roots = 0;
  const byTitle: Item[] = [];
  let audioMatches = 0;
  const complete = walkXml(xml, {
    open(path, attributes) {
      if (path.length === 1) roots++;
      if (path.length === 2 && path[0] === "rss" && path[1] === "channel") channels++;
      if (path.length === 3 && path[0] === "rss" && path[1] === "channel" && path[2] === "item") {
        sawTitle = false;
        item = {
          title: "",
          duration: "",
          guid: "",
          guidCount: 0,
          matchesGuid: false,
          matchesAudio: false,
          tracks: [],
        };
      }
      if (!item) return;
      if (path.length > 4 && (path[3] === "guid" || path[3] === "title")) malformedIdentity = true;
      if (path.length !== 4) return;
      if (path[3] === "title") {
        if (sawTitle) malformedIdentity = true;
        sawTitle = true;
      }
      if (path[3] === "guid") {
        item.guid = "";
        item.guidCount++;
      }
      const audio =
        path[3] === "enclosure"
          ? attributes.url
          : path[3] === "link" && attributes.rel === "enclosure"
            ? attributes.href
            : undefined;
      const url = audio?.trim();
      if (url) {
        item.enclosureUrl ??= url;
        if (url === episode.enclosureUrl) item.matchesAudio = true;
        if (episode.otherEnclosures?.has(url) && url !== episode.enclosureUrl) {
          item.audioConflict = "sibling";
        } else if (episode.enclosureUrl && url !== episode.enclosureUrl) {
          item.audioConflict ??= "different";
        }
      }
      if (path[3] === "podcast:transcript" && attributes.url?.trim()) {
        item.tracks.push({ url: attributes.url.trim(), type: attributes.type?.trim() || null });
      }
    },
    text(path, value) {
      if (!item || path.length !== 4) return;
      if (path[3] === "title") item.title += value;
      if (path[3] === "itunes:duration") item.duration += value;
      if (path[3] === "guid") item.guid += value;
    },
    close(path) {
      if (!item) return;
      if (path.length === 4 && path[3] === "guid") {
        item.guid = item.guid.trim();
        if (item.guid) {
          if (!episode.episodeGuid) {
            const key = item.guid;
            guidCounts.set(key, (guidCounts.get(key) ?? 0) + 1);
          } else if (item.guid.toLowerCase() === episode.episodeGuid.toLowerCase()) {
            similarGuid = true;
          }
          if (item.guid === episode.episodeGuid) item.matchesGuid = true;
        }
      }
      if (path.length !== 3) return;
      if (item.matchesAudio) audioMatches++;
      if (item.matchesGuid && byGuid.length < 2) {
        byGuid.push(item);
      }
      if (target && byTitle.length < 2 && normalizeLooseTitle(item.title) === target) {
        byTitle.push(item);
      }
      item = null;
    },
  });
  if (!complete || malformedIdentity || roots !== 1 || channels !== 1) return null;
  const exact = byGuid[0];
  if (exact) {
    const rssTitle = normalizeLooseTitle(exact.title);
    const titleConflict = normalizedTitle && rssTitle && normalizedTitle !== rssTitle;
    if (
      byGuid.length !== 1 ||
      exact.guidCount !== 1 ||
      exact.audioConflict === "sibling" ||
      (exact.audioConflict === "different" && titleConflict) ||
      (audioMatches > 0 && !exact.matchesAudio)
    )
      return null;
    return {
      episodeMatch: "guid" as const,
      tracks: exact.tracks,
      enclosure: selectedEnclosure(exact),
    };
  }
  const fallback = byTitle[0];
  if (!fallback || byTitle.length !== 1 || fallback.guidCount > 1 || fallback.audioConflict)
    return null;
  if (audioMatches > 1 || (audioMatches === 1 && !fallback.matchesAudio)) return null;
  if (
    fallback.guid &&
    (episode.episodeGuid ||
      guidCounts.get(fallback.guid) !== 1 ||
      episode.otherGuids?.has(fallback.guid))
  )
    return null;
  // A case-only resemblance cannot establish identity. Require the matching audio
  // before using a title alone in the presence of that competing signal.
  if (
    !fallback.matchesAudio &&
    (similarGuid ||
      Array.from(episode.otherGuids ?? []).some(
        (guid) => guid.toLowerCase() === fallback.guid.toLowerCase(),
      ))
  )
    return null;
  return {
    episodeMatch: "title" as const,
    tracks: fallback.tracks,
    enclosure: selectedEnclosure(fallback),
  };
}

function selectedEnclosure(item: Item) {
  return item.enclosureUrl
    ? {
        enclosureUrl: item.enclosureUrl,
        durationSeconds: parsePodcastDuration(item.duration.trim()),
      }
    : null;
}
