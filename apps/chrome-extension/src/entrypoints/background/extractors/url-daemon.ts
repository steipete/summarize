import { getDaemonOrigin } from "../../../lib/daemon-url";
import type { Settings } from "../../../lib/settings";
import type { Extractor, ExtractorContext, ExtractorResult } from "./types";

type UrlDaemonExtractResponse = {
  ok?: boolean;
  extracted?: {
    content?: string;
    title?: string | null;
    url?: string;
    truncated?: boolean;
    mediaDurationSeconds?: number | null;
    diagnostics?: ExtractorResult["diagnostics"] & {
      embeddedVideo?: {
        source?: string;
        composition?: string;
        confidence?: string;
        used?: boolean;
      };
    };
  };
  error?: string;
};

export async function fetchDaemonExtract(
  origin: string,
  ctx: Pick<
    ExtractorContext,
    | "daemonFetchImpl"
    | "fetchImpl"
    | "url"
    | "title"
    | "token"
    | "noCache"
    | "maxChars"
    | "includeDiagnostics"
    | "signal"
  >,
  captions?: Pick<Settings, "summaryTimestamps" | "youtubeMode">,
) {
  const res = await (ctx.daemonFetchImpl ?? ctx.fetchImpl)(`${origin}/v1/summarize`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ctx.token.trim()}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      url: ctx.url,
      title: ctx.title,
      mode: "url",
      extractOnly: true,
      ...(captions
        ? {
            videoMode: "auto",
            embeddedVideo: "auto",
            youtube: captions.youtubeMode || undefined,
            firecrawl: "off",
            timestamps: captions.summaryTimestamps,
          }
        : {}),
      ...(ctx.noCache ? { noCache: true } : {}),
      maxCharacters: ctx.maxChars,
      diagnostics: ctx.includeDiagnostics ? { includeContent: true } : null,
    }),
    signal: ctx.signal,
  });
  const json = (await res.json()) as UrlDaemonExtractResponse;
  return res.ok && json.ok ? (json.extracted ?? null) : null;
}

export const urlDaemonExtractor: Extractor = {
  name: "url-daemon",
  match: (ctx) => ctx.allowDaemon !== false && Boolean(ctx.token.trim()),
  async extract(ctx: ExtractorContext): Promise<ExtractorResult | null> {
    const extracted = await fetchDaemonExtract(await getDaemonOrigin(), ctx);
    if (!extracted) return null;
    const text = extracted.content?.trim() ?? "";
    if (text.length < ctx.minTextChars) return null;

    return {
      source: "url",
      diagnostics: extracted.diagnostics ?? null,
      extracted: {
        ok: true,
        url: extracted.url || ctx.url,
        title: extracted.title ?? ctx.title,
        text,
        truncated: Boolean(extracted.truncated),
        mediaDurationSeconds: extracted.mediaDurationSeconds ?? null,
        media: null,
      },
    };
  },
};
