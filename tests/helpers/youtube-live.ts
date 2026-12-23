import { appendFileSync } from "node:fs";

export function isYoutubeBotChallenge(playability: unknown): boolean {
  const { status, reason } = (playability ?? {}) as { status?: string; reason?: string };
  return (
    status === "LOGIN_REQUIRED" &&
    typeof reason === "string" &&
    /^Sign in to confirm you['’]re not a bot$/.test(reason)
  );
}

export function isYoutubeResolverBotChallenge(error: unknown): boolean {
  const prefix = "YouTube Android VR media unavailable (LOGIN_REQUIRED): ";
  return (
    error instanceof Error &&
    error.message.startsWith(prefix) &&
    isYoutubeBotChallenge({ status: "LOGIN_REQUIRED", reason: error.message.slice(prefix.length) })
  );
}

export function youtubeSkipNotice(check: string) {
  const message = `Skipped ${check} — YouTube returned LOGIN_REQUIRED (Sign in to confirm you're not a bot).`;
  process.stdout.write(`::notice title=YouTube bot challenge::${message}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- **${message}**\n`);
  }
  return message;
}
