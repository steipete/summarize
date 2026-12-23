import { afterEach, describe, expect, it, vi } from "vitest";
import { isYoutubeBotChallenge, isYoutubeResolverBotChallenge } from "./helpers/youtube-live.js";
import { playableWatchPage } from "./helpers/youtube-watch.js";

describe("live YouTube skip policy", () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each([403, 429, 500])(
    "fails a watch-page HTTP %s before looking at the body",
    async (status) => {
      const skip = vi.fn((): never => {
        throw new Error("unexpected skip");
      });
      vi.stubGlobal(
        "fetch",
        async () => new Response("Sign in to confirm you're not a bot", { status }),
      );
      await expect(
        playableWatchPage("https://www.youtube.com/watch?v=test", "test", skip),
      ).rejects.toThrow(`HTTP ${status}`);
      expect(skip).not.toHaveBeenCalled();
    },
  );
  const reason = "Sign in to confirm you’re not a bot";
  it.each([reason, reason.replace("’", "'")])(
    "recognizes only the login challenge: %s",
    (message) => {
      expect(isYoutubeBotChallenge({ status: "LOGIN_REQUIRED", reason: message })).toBe(true);
      expect(
        isYoutubeResolverBotChallenge(
          new Error(`YouTube Android VR media unavailable (LOGIN_REQUIRED): ${message}`),
        ),
      ).toBe(true);
    },
  );

  it.each([
    ["UNPLAYABLE", reason],
    ["LOGIN_REQUIRED", "Sign in to confirm your age"],
    ["LOGIN_REQUIRED", undefined],
    ["LOGIN_REQUIRED", `${reason}. SABR failed`],
  ])("keeps %s / %s red", (status, message) => {
    expect(isYoutubeBotChallenge({ status, reason: message })).toBe(false);
    expect(
      isYoutubeResolverBotChallenge(
        new Error(`YouTube Android VR media unavailable (${status}): ${message}`),
      ),
    ).toBe(false);
  });
  it("never skips a 403 or a sidepanel timeout", () => {
    expect(
      isYoutubeResolverBotChallenge(new Error("YouTube Android VR player request failed (403)")),
    ).toBe(false);
    expect(
      isYoutubeResolverBotChallenge(new Error("Sidepanel did not finish the browser summary.")),
    ).toBe(false);
  });
});
