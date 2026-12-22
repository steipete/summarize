import { withBunCompressionHeaders } from "../../../bun.js";
import { fetchWithTimeout } from "../../../link-preview/fetch-with-timeout.js";
import { extractInitialPlayerResponse } from "../../utils.js";
import { extractYoutubeiBootstrap } from "./api.js";
import { INNERTUBE_API_KEY_REGEX, REQUEST_HEADERS, isObjectLike } from "./captions-shared.js";

function coerceDurationSeconds(value: unknown): number | null {
  const asNumber =
    typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isFinite(asNumber) || asNumber <= 0) return null;
  return asNumber;
}

function coerceCount(value: unknown): number | null {
  const asNumber =
    typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(asNumber) || asNumber < 0) return null;
  return asNumber;
}

function extractDurationSecondsFromHtml(html: string): number | null {
  const candidates = [
    /"lengthSeconds":"(\d+)"/,
    /"lengthSeconds":(\d+)/,
    /"durationSeconds":"(\d+)"/,
    /"durationSeconds":(\d+)/,
  ];
  for (const pattern of candidates) {
    const match = html.match(pattern);
    if (!match?.[1]) continue;
    const value = Number(match[1]);
    if (Number.isFinite(value) && value > 0) return value;
  }
  return null;
}

export type YoutubePlayerMetadata = {
  durationSeconds: number | null;
  viewCount: number | null;
};

function extractPlayerMetadata(payload: Record<string, unknown>): YoutubePlayerMetadata {
  const details = isObjectLike(payload.videoDetails) ? payload.videoDetails : null;
  const microformat = isObjectLike(payload.microformat)
    ? payload.microformat.playerMicroformatRenderer
    : null;
  const renderer = isObjectLike(microformat) ? microformat : null;
  return {
    durationSeconds:
      coerceDurationSeconds(details?.lengthSeconds) ??
      coerceDurationSeconds(renderer?.lengthSeconds),
    viewCount: coerceCount(details?.viewCount) ?? coerceCount(renderer?.viewCount),
  };
}

export function extractYoutubeDurationSeconds(html: string): number | null {
  return (
    extractYoutubePlayerMetadata(html)?.durationSeconds ?? extractDurationSecondsFromHtml(html)
  );
}

export function extractYoutubePlayerMetadata(html: string): YoutubePlayerMetadata | null {
  const playerResponse = extractInitialPlayerResponse(html);
  return playerResponse ? extractPlayerMetadata(playerResponse) : null;
}

export function extractInnertubeApiKey(html: string): string | null {
  const match = html.match(INNERTUBE_API_KEY_REGEX);
  const key = match?.[1] ?? match?.[2] ?? null;
  return typeof key === "string" && key.trim().length > 0 ? key.trim() : null;
}

export const androidContext = { client: { clientName: "ANDROID", clientVersion: "20.10.38" } };

export function playerHeaders() {
  return withBunCompressionHeaders({
    "Content-Type": "application/json",
    ...REQUEST_HEADERS,
    Accept: "application/json",
  });
}

async function fetchYoutubePlayerPayload(
  fetchImpl: typeof fetch,
  { html, videoId, timeoutMs }: { html: string; videoId: string; timeoutMs?: number },
): Promise<Record<string, unknown> | null> {
  const bootstrap = extractYoutubeiBootstrap(html);
  const apiKey = bootstrap?.apiKey ?? extractInnertubeApiKey(html);
  if (!apiKey) return null;

  const context = bootstrap?.context;
  const requestBody = {
    context: isObjectLike(context?.client) ? context : androidContext,
    videoId,
  };

  try {
    return await fetchWithTimeout(
      fetchImpl,
      `https://www.youtube.com/youtubei/v1/player?key=${apiKey}`,
      {
        method: "POST",
        headers: playerHeaders(),
        body: JSON.stringify(requestBody),
      },
      timeoutMs,
      async (response) => {
        if (!response.ok) return null;
        const parsed: unknown = await response.json();
        return isObjectLike(parsed) ? parsed : null;
      },
    );
  } catch {
    return null;
  }
}

export async function fetchYoutubePlayerMetadata(
  fetchImpl: typeof fetch,
  { html, videoId, timeoutMs }: { html: string; videoId: string; timeoutMs?: number },
): Promise<YoutubePlayerMetadata | null> {
  const payload = await fetchYoutubePlayerPayload(fetchImpl, { html, videoId, timeoutMs });
  return payload ? extractPlayerMetadata(payload) : null;
}
