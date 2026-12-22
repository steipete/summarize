import { isTwitterStatusUrl } from "@steipete/summarize-core/content/url";
import { CliError, cliMessage, type CliMessage } from "../locale.js";
import { execTweetCli } from "./bird/exec.js";
import { parseBirdTweetPayload, parseXurlTweetPayload } from "./bird/parse.js";
import type { BirdTweetPayload, TweetCliClient } from "./bird/types.js";
import { TWITTER_HOSTS } from "./constants.js";
import { hasBirdCli, hasXurlCli } from "./env.js";

export type { TweetCliClient } from "./bird/types.js";

function parseTweetId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (!TWITTER_HOSTS.has(host)) return null;
    const match = parsed.pathname.match(/\/status\/(\d+)/);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

function buildXurlTweetEndpoint(tweetId: string): string {
  const params = new URLSearchParams({
    expansions: "author_id,attachments.media_keys",
    "tweet.fields": "created_at,attachments,entities,note_tweet,article",
    "user.fields": "username,name",
    "media.fields": "type,url,preview_image_url,variants",
  });
  return `/2/tweets/${tweetId}?${params.toString()}`;
}

type TweetRequest = {
  url: string;
  timeoutMs: number;
  env: Record<string, string | undefined>;
};

async function readTweet(
  client: TweetCliClient,
  argv: string[],
  { timeoutMs, env }: TweetRequest,
): Promise<BirdTweetPayload> {
  const isXurl = client === "xurl";
  const stdout = await execTweetCli(client, argv, timeoutMs, env);
  if (!stdout) throw new CliError(isXurl ? "error.xurlEmpty" : "error.birdEmpty");
  try {
    const raw: unknown = JSON.parse(stdout);
    return isXurl ? parseXurlTweetPayload(raw) : parseBirdTweetPayload(raw);
  } catch (error) {
    if (error instanceof CliError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new CliError(isXurl ? "error.xurlJson" : "error.birdJson", { message });
  }
}

export async function readTweetWithXurl(args: TweetRequest): Promise<BirdTweetPayload> {
  const id = parseTweetId(args.url);
  if (!id) throw new CliError("error.xurlInput");
  return readTweet("xurl", [buildXurlTweetEndpoint(id)], args);
}

export function readTweetWithBird(args: TweetRequest): Promise<BirdTweetPayload> {
  return readTweet("bird", ["read", args.url, "--json-full"], args);
}

function tweetError(error: unknown) {
  if (error instanceof CliError) return error.descriptor();
  return error instanceof Error ? error.message : String(error);
}

export async function readTweetWithPreferredClient(args: TweetRequest): Promise<BirdTweetPayload> {
  const attempts: Array<[TweetCliClient, () => Promise<BirdTweetPayload>]> = [];
  if (hasXurlCli(args.env)) {
    attempts.push(["xurl", () => readTweetWithXurl(args)]);
  }
  if (hasBirdCli(args.env)) {
    attempts.push(["bird", () => readTweetWithBird(args)]);
  }

  let failure: CliMessage | undefined;
  for (const [client, run] of attempts) {
    try {
      return await run();
    } catch (error) {
      const next = cliMessage("error.tweetClient", { client, error: tweetError(error) });
      failure = failure ? cliMessage("error.sequence", { first: failure, next }) : next;
    }
  }

  if (failure) {
    throw new CliError(failure.key, failure.values);
  }
  throw new CliError("error.noTwitterCli");
}

export function withBirdTip(
  error: unknown,
  url: string | null,
  env: Record<string, string | undefined>,
): Error {
  if (!url || !isTwitterStatusUrl(url) || hasXurlCli(env) || hasBirdCli(env)) {
    return error instanceof Error ? error : new Error(String(error));
  }
  return new CliError(
    "error.withTwitterTip",
    { message: tweetError(error) },
    error instanceof Error ? { cause: error } : undefined,
  );
}
