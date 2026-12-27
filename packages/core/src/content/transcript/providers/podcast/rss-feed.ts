export function looksLikeRssOrAtomFeed(xml: string): boolean {
  const head = xml.slice(0, 4096).toLowerCase();
  return head.includes("<rss") || head.includes("<feed");
}

export function extractEnclosureFromFeed(
  xml: string,
): { enclosureUrl: string; durationSeconds: number | null } | null {
  const items = extractFeedItems(xml);
  for (const item of items) {
    const enclosure = extractEnclosure(item);
    if (enclosure) return enclosure;
  }

  return extractEnclosure(xml);
}

export function extractEnclosureForEpisode(
  feedXml: string,
  episodeTitle: string,
): { enclosureUrl: string; durationSeconds: number | null } | null {
  const normalizedTarget = normalizeLooseTitle(episodeTitle);
  if (!normalizedTarget) return null;
  const items = extractFeedItems(feedXml);
  for (const item of items) {
    const title = extractItemTitle(item);
    if (!title) continue;
    if (normalizeLooseTitle(title) !== normalizedTarget) continue;
    const enclosure = extractEnclosure(item);
    if (enclosure) return enclosure;
  }
  return null;
}

function stripCdata(value: string): string {
  return value
    .replaceAll(/<!\[CDATA\[/gi, "")
    .replaceAll(/\]\]>/g, "")
    .trim();
}

export function extractItemDurationSeconds(itemXml: string): number | null {
  const match = itemXml.match(/<itunes:duration>([\s\S]*?)<\/itunes:duration>/i);
  if (!match?.[1]) return null;
  return parsePodcastDuration(stripCdata(match[1]));
}

export function parsePodcastDuration(raw: string): number | null {
  if (!raw) return null;

  if (/^\d+$/.test(raw)) {
    const seconds = Number(raw);
    return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
  }

  const parts = raw.split(":").map((value) => value.trim());
  if (parts.length < 2 || parts.length > 3) return null;
  if (parts.some((value) => !/^\d+$/.test(value))) return null;
  const values = parts.map(Number);
  if (!values.every(Number.isFinite)) return null;
  const [hours, minutes, seconds] = values.length === 3 ? values : [0, ...values];
  if (seconds >= 60 || (values.length === 3 && minutes >= 60)) return null;
  const duration = hours * 3600 + minutes * 60 + seconds;
  return duration > 0 ? duration : null;
}

export function decodeXmlEntities(value: string): string {
  return value
    .replaceAll(/&amp;/gi, "&")
    .replaceAll(/&#38;/g, "&")
    .replaceAll(/&lt;/gi, "<")
    .replaceAll(/&gt;/gi, ">")
    .replaceAll(/&quot;/gi, '"')
    .replaceAll(/&apos;/gi, "'");
}

export function normalizeLooseTitle(value: string): string {
  const normalized = value
    .toLowerCase()
    .normalize("NFKD")
    // Keep Latin accent folding, but preserve meaningful marks in other scripts.
    .replaceAll(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .replaceAll(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
  return /[\p{L}\p{N}]/u.test(normalized) ? normalized : "";
}

export function extractFeedItems(xml: string): string[] {
  return xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];
}

export function extractItemTitle(itemXml: string): string | null {
  const match = itemXml.match(/<title>([\s\S]*?)<\/title>/i);
  if (!match?.[1]) return null;
  const raw = stripCdata(match[1]);
  return raw.length > 0 ? raw : null;
}

function extractEnclosure(
  xml: string,
): { enclosureUrl: string; durationSeconds: number | null } | null {
  const enclosureMatch = xml.match(/<enclosure\b[^>]*\burl\s*=\s*(['"])([^'"]+)\1/i);
  const enclosureUrl =
    enclosureMatch?.[2] ??
    xml.match(/<link\b[^>]*\brel\s*=\s*(['"])enclosure\1[^>]*\bhref\s*=\s*(['"])([^'"]+)\2/i)?.[3];
  return enclosureUrl ? { enclosureUrl, durationSeconds: extractItemDurationSeconds(xml) } : null;
}
