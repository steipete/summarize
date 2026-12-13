import { fetchWithTimeout } from "../../../link-preview/fetch-with-timeout.js";
import { isRecord } from "../../utils.js";

/** Pinto Studio's "Youtube Transcript Scraper". */
export const DEFAULT_APIFY_YOUTUBE_ACTOR = "faVsWy9VTSNVIhWpR";
export const APIFY_YOUTUBE_ACTOR_ENV = "SUMMARIZE_APIFY_YOUTUBE_ACTOR";

const ACTOR_PART = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * Accepts an Actor id (`faVsWy9VTSNVIhWpR`), `username/actor-name`, `username~actor-name`
 * or an Apify Store link, and returns the form the Apify API takes in its path.
 * Anything else falls back to the default Actor.
 */
export function resolveApifyYoutubeActor(env?: Record<string, string | undefined>): string {
  const raw = (env ?? process.env)[APIFY_YOUTUBE_ACTOR_ENV]?.trim();
  if (!raw) return DEFAULT_APIFY_YOUTUBE_ACTOR;

  let value = raw;
  const storeLink = /^(?:https?:\/\/)?(?:www\.|console\.)?apify\.com\/(?:actors\/)?([^?#]+)/i.exec(
    value,
  );
  if (storeLink?.[1]) value = storeLink[1].replace(/\/+$/, "");

  const parts = value.split(/[/~]/);
  if (parts.length > 2 || !parts.every((part) => ACTOR_PART.test(part))) {
    return DEFAULT_APIFY_YOUTUBE_ACTOR;
  }
  return parts.join("~");
}

/**
 * Cache tag for the configured Actor, or null for the default Actor. Callers add it to the
 * transcript and extraction cache keys, so switching Actors never returns another Actor's
 * cached transcript, while caches written with the default Actor keep their keys.
 */
export function apifyYoutubeCacheTag(env?: Record<string, string | undefined>): string | null {
  const actor = resolveApifyYoutubeActor(env);
  return actor === DEFAULT_APIFY_YOUTUBE_ACTOR ? null : `apify=${actor}`;
}

function joinTextLines(items: unknown): string | null {
  if (!Array.isArray(items)) return null;
  const lines: string[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    const text = typeof item.text === "string" ? item.text.trim() : "";
    if (text) lines.push(text);
  }
  return lines.length > 0 ? lines.join("\n") : null;
}

/**
 * Reads one dataset item. Supports Pinto Studio's `data: [{ text }]` and the common
 * shapes of other transcript Actors: a `text` or `transcript` string, or a
 * `transcript` / `segments` array of `{ text }`.
 */
function normalizeApifyTranscriptItem(item: Record<string, unknown>): string | null {
  const fromSegments =
    joinTextLines(item.data) ?? joinTextLines(item.transcript) ?? joinTextLines(item.segments);
  if (fromSegments) return fromSegments;

  for (const key of ["text", "transcript"] as const) {
    const value = item[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

export const fetchTranscriptWithApify = async (
  fetchImpl: typeof fetch,
  apifyApiToken: string | null,
  url: string,
  actor: string = DEFAULT_APIFY_YOUTUBE_ACTOR,
): Promise<string | null> => {
  if (!apifyApiToken) {
    return null;
  }

  try {
    const response = await fetchWithTimeout(
      fetchImpl,
      `https://api.apify.com/v2/acts/${actor}/run-sync-get-dataset-items?token=${apifyApiToken}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // `videoUrl` is Pinto Studio's input; `videos` is the list input most other
        // transcript Actors take. Apify passes fields an Actor doesn't define through unused.
        body: JSON.stringify({
          videoUrl: url,
          videos: [url],
        }),
      },
      45_000,
    );

    if (!response.ok) {
      return null;
    }

    const payload = await response.json();
    if (!Array.isArray(payload)) {
      return null;
    }

    for (const item of payload) {
      if (!isRecord(item)) {
        continue;
      }
      const normalized = normalizeApifyTranscriptItem(item);
      if (normalized) {
        return normalized;
      }
    }

    return null;
  } catch {
    return null;
  }
};
