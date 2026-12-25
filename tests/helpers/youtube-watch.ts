import { extractInitialPlayerResponse } from "../../packages/core/src/content/transcript/utils.js";
import { isYoutubeBotChallenge, youtubeSkipNotice } from "./youtube-live.js";

// A blocked watch page may still expose bootstrap data. Check the actual player
// response before follow-up requests can obscure the challenge with a generic 403.
export async function playableWatchPage(
  url: string,
  check: string,
  skip: (reason: string) => never,
) {
  const response = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/122 Safari/537.36",
    },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`YouTube watch page returned HTTP ${response.status}`);
  const html = await response.text();
  const playability = extractInitialPlayerResponse(html)?.playabilityStatus;
  if (isYoutubeBotChallenge(playability)) skip(youtubeSkipNotice(check));
  const status = (playability as { status?: string } | undefined)?.status;
  if (status !== "OK")
    throw new Error(`YouTube watch page is not playable (${status ?? "missing status"})`);
  return html;
}
