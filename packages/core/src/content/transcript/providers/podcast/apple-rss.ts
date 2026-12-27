import { walkXml } from "../../../html-document.js";
import { normalizeLooseTitle } from "./rss-feed.js";

export type AppleEpisodeIdentity = {
  episodeGuid?: string;
  otherGuids?: ReadonlySet<string>;
  ambiguousTitle?: boolean;
};

export type TranscriptCandidate = { url: string; type: string | null };

type Item = {
  title: string;
  guid: string;
  guidCount: number;
  matchesGuid: boolean;
  tracks: TranscriptCandidate[];
};

export function selectAppleRssEpisode(xml: string, title: string, episode: AppleEpisodeIdentity) {
  const target = episode.ambiguousTitle ? "" : normalizeLooseTitle(title);
  let item: Item | null = null;
  // Count all matches, including items without a transcript. A later item can
  // invalidate an earlier match, so defer the network request until the end.
  const byGuid: Item[] = [];
  const byTitle: Item[] = [];
  const complete = walkXml(xml, {
    open(path, attributes) {
      if (path.length === 3 && path[0] === "rss" && path[1] === "channel" && path[2] === "item") {
        item = { title: "", guid: "", guidCount: 0, matchesGuid: false, tracks: [] };
      }
      if (!item || path.length !== 4) return;
      if (path[3] === "guid") {
        item.guid = "";
        item.guidCount++;
      }
      if (path[3] === "podcast:transcript" && attributes.url?.trim()) {
        item.tracks.push({ url: attributes.url.trim(), type: attributes.type?.trim() || null });
      }
    },
    text(path, value) {
      if (!item || path.length !== 4) return;
      if (path[3] === "title") item.title += value;
      if (path[3] === "guid") item.guid += value;
    },
    close(path) {
      if (!item) return;
      if (path.length === 4 && path[3] === "guid") {
        item.guid = item.guid.trim();
        if (item.guid === episode.episodeGuid) item.matchesGuid = true;
      }
      if (path.length !== 3) return;
      if (item.matchesGuid && byGuid.length < 2) {
        byGuid.push(item);
      }
      if (target && byTitle.length < 2 && normalizeLooseTitle(item.title) === target) {
        byTitle.push(item);
      }
      item = null;
    },
  });
  if (!complete) return null;
  const exact = byGuid[0];
  if (exact && byGuid.length === 1 && exact.guidCount === 1) {
    return { episodeMatch: "guid" as const, tracks: exact.tracks };
  }
  const fallback = byTitle[0];
  if (
    fallback &&
    byTitle.length === 1 &&
    fallback.guidCount <= 1 &&
    !episode.otherGuids?.has(fallback.guid)
  ) {
    return { episodeMatch: "title" as const, tracks: fallback.tracks };
  }
  return null;
}
