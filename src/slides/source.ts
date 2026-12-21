import { resolveLocalDirectMediaSource } from "@steipete/summarize-core/content/local-file";
import type { ExtractedLinkContent } from "../content/index.js";
import { extractYouTubeVideoId, isDirectVideoInput } from "../content/index.js";
import { buildDirectSourceId, buildYoutubeSourceId } from "./source-id.js";
import type { SlideSource } from "./types.js";

export { isDirectVideoInput } from "../content/index.js";

function resolveLocalDirectVideoSource(raw: string): SlideSource | null {
  const local = resolveLocalDirectMediaSource(raw, "video");
  if (!local) return null;
  return {
    url: local.fileUrl,
    kind: "direct",
    sourceId: buildDirectSourceId(`${local.fileUrl}#mtime=${Math.round(local.mtimeMs).toString()}`),
  };
}

function youtubeSource(videoId: string): SlideSource {
  return {
    url: `https://www.youtube.com/watch?v=${videoId}`,
    kind: "youtube",
    sourceId: buildYoutubeSourceId(videoId),
  };
}

function directSource(url: string): SlideSource {
  return { url, kind: "direct", sourceId: buildDirectSourceId(url) };
}

export function resolveSlideSource({
  url,
  extracted,
}: {
  url: string;
  extracted: ExtractedLinkContent;
}): SlideSource | null {
  const directUrl = extracted.video?.url ?? extracted.url;
  const youtubeCandidate =
    extractYouTubeVideoId(extracted.video?.url ?? "") ??
    extractYouTubeVideoId(extracted.url) ??
    extractYouTubeVideoId(url);
  if (youtubeCandidate) return youtubeSource(youtubeCandidate);

  if (
    extracted.video?.kind === "direct" ||
    isDirectVideoInput(directUrl) ||
    isDirectVideoInput(url)
  ) {
    const normalized = directUrl || url;
    return resolveLocalDirectVideoSource(normalized) ?? directSource(normalized);
  }

  return null;
}

export function resolveSlideSourceFromUrl(url: string): SlideSource | null {
  const youtubeCandidate = extractYouTubeVideoId(url);
  if (youtubeCandidate) return youtubeSource(youtubeCandidate);

  return resolveLocalDirectVideoSource(url) ?? (isDirectVideoInput(url) ? directSource(url) : null);
}
