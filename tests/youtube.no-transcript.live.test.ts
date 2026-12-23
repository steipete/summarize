import { describe, expect, it } from "vitest";
import { extractInitialPlayerResponse } from "../packages/core/src/content/transcript/utils.js";
import { createLinkPreviewClient } from "../src/content/index.js";
import { isYoutubeBotChallenge, youtubeSkipNotice } from "./helpers/youtube-live.js";
import { playableWatchPage } from "./helpers/youtube-watch.js";

const LIVE = process.env.SUMMARIZE_LIVE_TESTS === "1";
const NO_TRANSCRIPT_URL =
  process.env.SUMMARIZE_LIVE_NO_TRANSCRIPT_URL ?? "https://www.youtube.com/watch?v=XJ1SaNX4s8I";

describe("live YouTube transcript (web, no captions)", () => {
  const run = LIVE ? it : it.skip;

  run(
    "returns unavailable transcript when captions are missing",
    async ({ skip }) => {
      await playableWatchPage(NO_TRANSCRIPT_URL, "captionless video extraction", skip);
      let playability: unknown;
      const failures: string[] = [];
      const client = createLinkPreviewClient({
        fetch: async (input, init) => {
          // Extraction can turn a failed fetch into "unavailable". Record it before fallback.
          const path = new URL(input instanceof Request ? input.url : input).pathname;
          try {
            const timeout = AbortSignal.timeout(30_000);
            const signal = init?.signal ?? (input instanceof Request ? input.signal : null);
            const response = await fetch(input, {
              ...init,
              signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
            });
            if (
              !response.ok &&
              !(response.status >= 300 && response.status < 400 && response.headers.has("location"))
            ) {
              failures.push(`${path} HTTP ${response.status}`);
            }
            if (response.ok) {
              // A 200 alone does not verify that the transcript body arrived.
              const body = await response.clone().text();
              if (response.headers.get("content-type")?.includes("text/html")) {
                playability ??= extractInitialPlayerResponse(body)?.playabilityStatus;
              }
            }
            return response;
          } catch (error) {
            failures.push(`${path} fetch failed`);
            throw error;
          }
        },
      });
      const result = await client.fetchLinkContent(NO_TRANSCRIPT_URL, {
        timeoutMs: 120_000,
        youtubeTranscript: "web",
      });

      // A login page with no captions is not a successful negative test.
      expect(failures).toEqual([]);
      if (isYoutubeBotChallenge(playability))
        skip(youtubeSkipNotice("captionless video extraction"));
      expect(playability).toMatchObject({ status: "OK" });
      expect(result.transcriptSource).toBe("unavailable");
      expect(result.transcriptCharacters).toBeNull();
    },
    180_000,
  );
});
