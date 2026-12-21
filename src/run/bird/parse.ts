import { CliError } from "../../locale.js";
import { asRecord, asNumber, asArray, asString } from "./fields.js";
import { extractMediaFromBirdRaw, extractMediaFromXurlRaw } from "./media.js";
import type { BirdTweetPayload } from "./types.js";

function resolveXurlTopLevelError(root: Record<string, unknown> | null): CliError | null {
  if (!root) return null;
  const status = asNumber(root.status);
  const title = asString(root.title)?.trim();
  const detail = asString(root.detail)?.trim();
  if (!status && !title && !detail) return null;

  const label = detail || title || "";
  const unauthorized =
    status === 401 || /* i18n-ignore: External X API diagnostic. */ /unauthorized/i.test(label);
  return new CliError("error.xurlTopLevel", {
    message: label,
    hasMessage: Boolean(label),
    status: status ?? 0,
    hasStatus: Boolean(status),
    unauthorized,
  });
}

function resolveXurlArticleText(article: Record<string, unknown> | null): string | null {
  if (!article) return null;

  const title = asString(article.title)?.trim() ?? "";
  const body =
    asString(article.text)?.trim() ??
    asString(article.body)?.trim() ??
    asString(article.preview_text)?.trim() ??
    asString(article.excerpt)?.trim() ??
    "";

  if (title && body && !body.includes(title)) {
    return `${title}\n\n${body}`;
  }
  if (body) return body;
  if (title) return title;

  return resolveXurlArticleText(asRecord(asRecord(article.article_results)?.result));
}

function resolveXurlTweetText(data: Record<string, unknown>): string | null {
  const dataText = asString(data.text)?.trim() ?? "";
  const noteTweet = asRecord(data.note_tweet);
  const noteTweetText = asString(noteTweet?.text)?.trim() ?? "";
  const articleText = resolveXurlArticleText(asRecord(data.article)) ?? "";
  let text = dataText;
  if (noteTweetText.length > text.length) text = noteTweetText;
  if (articleText.length > text.length) text = articleText;
  return text || null;
}

export function parseXurlTweetPayload(raw: unknown): BirdTweetPayload {
  const root = asRecord(raw);
  const topLevelError = resolveXurlTopLevelError(root);
  if (topLevelError) throw topLevelError;

  const errors = asArray(root?.errors);
  if (errors && errors.length > 0) {
    const first = asRecord(errors[0]);
    const message = asString(first?.message);
    if (message) throw new CliError("error.xurlApi", { message });
  }

  const data = asRecord(root?.data);
  if (!data) {
    throw new CliError("error.xurlPayload");
  }

  const text = resolveXurlTweetText(data);
  if (!text) {
    throw new CliError("error.xurlPayload");
  }

  const includes = asRecord(root?.includes);
  const users = asArray(includes?.users) ?? [];
  const authorId = asString(data.author_id);
  const authorRecord =
    users.map((entry) => asRecord(entry)).find((entry) => asString(entry?.id) === authorId) ?? null;

  return {
    id: asString(data.id) ?? undefined,
    text,
    author:
      authorRecord && (asString(authorRecord.username) || asString(authorRecord.name))
        ? {
            username: asString(authorRecord.username) ?? undefined,
            name: asString(authorRecord.name) ?? undefined,
          }
        : undefined,
    createdAt: asString(data.created_at) ?? undefined,
    media: extractMediaFromXurlRaw(raw),
    client: "xurl",
  };
}

export function parseBirdTweetPayload(raw: unknown): BirdTweetPayload {
  const tweet = asRecord(Array.isArray(raw) ? raw[0] : raw);
  if (!tweet || typeof tweet.text !== "string") {
    throw new CliError("error.birdPayload");
  }
  const { _raw, ...rest } = tweet;
  const media = extractMediaFromBirdRaw(_raw);
  return { ...rest, text: tweet.text, media, client: "bird" };
}
