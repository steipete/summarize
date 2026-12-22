import { asRecord, asNumber, asArray, asString } from "./fields.js";
import type { BirdTweetMedia } from "./types.js";

const URL_PREFIX_PATTERN = /^https?:\/\//i;

const isLikelyVideoUrl = (url: string): boolean =>
  url.includes("video.twimg.com") || url.includes("/i/broadcasts/") || url.endsWith(".m3u8");

function extractVariants(
  entries: unknown[],
  source: "xurl" | "extended_entities",
  mediaKeys?: Set<string>,
): BirdTweetMedia | null {
  const urls = new Set<string>();
  let preferredUrl: string | null = null;
  let preferredBitrate = -1;
  let kind: BirdTweetMedia["kind"] = "video";

  for (const entry of entries) {
    const media = asRecord(entry);
    if (!media) continue;
    const key = asString(media.media_key);
    if (mediaKeys?.size && key && !mediaKeys.has(key)) continue;
    if (media.type !== "video" && media.type !== "animated_gif" && media.type !== "audio") continue;
    if (media.type === "audio") kind = "audio";
    const info = source === "xurl" ? media : asRecord(media.video_info);
    for (const variant of asArray(info?.variants) ?? []) {
      const item = asRecord(variant);
      const url = asString(item?.url);
      if (!url) continue;
      if (URL_PREFIX_PATTERN.test(url)) urls.add(url);
      const bitrate = asNumber(source === "xurl" ? item?.bit_rate : item?.bitrate) ?? -1;
      if (asString(item?.content_type)?.includes("video/mp4") && bitrate >= preferredBitrate) {
        preferredBitrate = bitrate;
        preferredUrl = url;
      } else {
        preferredUrl ??= url;
      }
    }
    if (source === "xurl" && typeof media.url === "string" && media.url) {
      if (URL_PREFIX_PATTERN.test(media.url)) urls.add(media.url);
      preferredUrl ??= media.url;
    }
  }
  return urls.size ? { kind, urls: [...urls], preferredUrl, source } : null;
}

export function extractMediaFromBirdRaw(raw: unknown): BirdTweetMedia | null {
  const root = asRecord(raw);
  if (!root) return null;
  const legacy = asRecord(root.legacy);
  const extended = asRecord(legacy?.extended_entities);
  const variants = extractVariants(asArray(extended?.media) ?? [], "extended_entities");
  if (variants) return variants;

  const urls = new Set<string>();
  const card = asRecord(asRecord(root.card)?.legacy);
  for (const binding of asArray(card?.binding_values) ?? []) {
    const record = asRecord(binding);
    if (record?.key !== "broadcast_url") continue;
    const url = asString(asRecord(record.value)?.string_value);
    if (url && URL_PREFIX_PATTERN.test(url)) urls.add(url);
  }

  const source = urls.size ? "card" : "entities";
  if (source === "entities") {
    for (const entity of asArray(asRecord(legacy?.entities)?.urls) ?? []) {
      const expanded = asString(asRecord(entity)?.expanded_url);
      if (expanded && isLikelyVideoUrl(expanded) && URL_PREFIX_PATTERN.test(expanded))
        urls.add(expanded);
    }
  }
  if (!urls.size) return null;
  const list = [...urls];
  return { kind: "video", urls: list, preferredUrl: list[0], source };
}

export function extractMediaFromXurlRaw(raw: unknown): BirdTweetMedia | null {
  const root = asRecord(raw);
  const attachments = asRecord(asRecord(root?.data)?.attachments);
  const keys = asArray(attachments?.media_keys) ?? [];
  const mediaKeys = new Set(
    keys.filter((key): key is string => typeof key === "string" && key.length > 0),
  );
  return extractVariants(asArray(asRecord(root?.includes)?.media) ?? [], "xurl", mediaKeys);
}
