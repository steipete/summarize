import {
  DIRECT_MEDIA_EXTENSIONS,
  inferDirectMediaKind,
  isDirectMediaExtension,
  isDirectMediaUrl,
  isDirectVideoInput,
} from "./direct-media.js";
import { isPodcastHost } from "./link-preview/content/podcast-utils.js";
import { isTwitterBroadcastUrl, isTwitterStatusUrl } from "./link-preview/content/twitter-utils.js";

export const isYouTubeUrl = (rawUrl: string): boolean => {
  try {
    const hostname = new URL(rawUrl).hostname.toLowerCase();
    return (
      hostname === "youtube.com" || hostname.endsWith(".youtube.com") || hostname === "youtu.be"
    );
  } catch {
    const lower = rawUrl.toLowerCase();
    return lower.includes("youtube.com") || lower.includes("youtu.be");
  }
};

const YOUTUBE_VIDEO_ID_PATTERN = /^[a-zA-Z0-9_-]{11}$/;

export function isYouTubeVideoUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    const hostname = url.hostname.toLowerCase();

    if (hostname === "youtu.be") {
      return Boolean(url.pathname.split("/").filter(Boolean)[0]);
    }

    if (hostname !== "youtube.com" && !hostname.endsWith(".youtube.com")) {
      return false;
    }

    if (url.pathname === "/watch") {
      return Boolean(url.searchParams.get("v")?.trim());
    }

    return (
      url.pathname.startsWith("/shorts/") ||
      url.pathname.startsWith("/live/") ||
      url.pathname.startsWith("/embed/") ||
      url.pathname.startsWith("/v/")
    );
  } catch {
    return false;
  }
}

export function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    const hostname = url.hostname.toLowerCase();
    let candidate: string | null = null;
    if (hostname === "youtu.be") {
      candidate = url.pathname.split("/")[1] ?? null;
    }
    if (hostname === "youtube.com" || hostname.endsWith(".youtube.com")) {
      if (url.pathname.startsWith("/watch")) {
        candidate = url.searchParams.get("v");
      } else if (url.pathname.startsWith("/shorts/")) {
        candidate = url.pathname.split("/")[2] ?? null;
      } else if (url.pathname.startsWith("/live/")) {
        candidate = url.pathname.split("/")[2] ?? null;
      } else if (url.pathname.startsWith("/embed/")) {
        candidate = url.pathname.split("/")[2] ?? null;
      } else if (url.pathname.startsWith("/v/")) {
        candidate = url.pathname.split("/")[2] ?? null;
      }
    }

    const trimmed = candidate?.trim() ?? "";
    if (!trimmed) {
      return null;
    }
    return YOUTUBE_VIDEO_ID_PATTERN.test(trimmed) ? trimmed : null;
  } catch {
    // ignore parsing errors
  }
  return null;
}

export function parseBilibiliVideoUrl(rawUrl: string) {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.port !== "" ||
    url.username !== "" ||
    url.password !== "" ||
    (url.hostname !== "bilibili.com" && url.hostname !== "www.bilibili.com")
  ) {
    return null;
  }
  const videoId = url.pathname.match(
    /^\/(?:[a-z]{2}(?:-Han[st])?\/)?video\/(BV[a-zA-Z0-9]{10})\/?$/,
  )?.[1];
  if (!videoId) return null;
  const parts = url.searchParams.getAll("p");
  const part = parts.length === 0 ? 1 : Number(parts[0]);
  if (
    parts.length > 1 ||
    (parts.length === 1 && !/^\d+$/.test(parts[0] ?? "")) ||
    !Number.isSafeInteger(part) ||
    part < 1
  ) {
    throw new Error(
      "Invalid Bilibili video part. Use a single positive integer for ?p= (for example, ?p=2).",
    );
  }
  return {
    videoId,
    part,
    url: `https://www.bilibili.com/video/${videoId}/${part > 1 ? `?p=${part}` : ""}`,
  };
}

const LOOM_VIDEO_ID_PATTERN = /^[a-f0-9]{32}$/;

export function isLoomVideoUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.port !== "" ||
      url.username !== "" ||
      url.password !== ""
    ) {
      return false;
    }

    const hostname = url.hostname.toLowerCase();
    if (hostname !== "loom.com" && hostname !== "www.loom.com") {
      return false;
    }

    const parts = url.pathname.split("/").filter(Boolean);
    return (
      parts.length === 2 &&
      (parts[0] === "share" || parts[0] === "embed") &&
      LOOM_VIDEO_ID_PATTERN.test(parts[1] ?? "")
    );
  } catch {
    return false;
  }
}

export function shouldPreferUrlMode(url: string): boolean {
  return (
    isYouTubeVideoUrl(url) ||
    isTwitterStatusUrl(url) ||
    isTwitterBroadcastUrl(url) ||
    isDirectMediaUrl(url) ||
    isPodcastHost(url)
  );
}

export { isTwitterBroadcastUrl, isTwitterStatusUrl, isPodcastHost };
export {
  DIRECT_MEDIA_EXTENSIONS,
  inferDirectMediaKind,
  isDirectMediaExtension,
  isDirectMediaUrl,
  isDirectVideoInput,
};

export function extractApplePodcastIds(
  url: string,
): { showId: string; episodeId: string | null } | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (host !== "podcasts.apple.com") return null;
    const showId = parsed.pathname.match(/\/id(\d+)(?:\/|$)/)?.[1] ?? null;
    if (!showId) return null;
    const episodeIdRaw = parsed.searchParams.get("i");
    const episodeId = episodeIdRaw && /^\d+$/.test(episodeIdRaw) ? episodeIdRaw : null;
    return { showId, episodeId };
  } catch {
    return null;
  }
}
