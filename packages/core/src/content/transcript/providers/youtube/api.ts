import { withBunCompressionHeaders } from "../../../bun.js";
import { fetchWithTimeout } from "../../../link-preview/fetch-with-timeout.js";
import type { TranscriptSegment } from "../../../link-preview/types.js";
import { parseTimestampToMs } from "../../timestamps.js";
import { extractYoutubeBootstrapConfig, isRecord } from "../../utils.js";
import { REQUEST_HEADERS, type TranscriptPayload } from "./captions-shared.js";

export interface YoutubeTranscriptConfig {
  apiKey: string;
  context: Record<string, unknown>;
  params: string;
  visitorData?: string | null;
  clientName?: string | null;
  clientVersion?: string | null;
  pageCl?: number | null;
  pageLabel?: string | null;
}

export function buildYoutubeiHeaders(
  originalUrl: string,
  config: Pick<
    YoutubeTranscriptConfig,
    "clientName" | "clientVersion" | "visitorData" | "pageCl" | "pageLabel"
  >,
): Record<string, string> {
  const headers: Record<string, string> = withBunCompressionHeaders({
    "Content-Type": "application/json",
    "User-Agent": REQUEST_HEADERS["User-Agent"],
    Accept: "application/json",
    Origin: "https://www.youtube.com",
    Referer: originalUrl,
    "X-Goog-AuthUser": "0",
    "X-Youtube-Bootstrap-Logged-In": "false",
  });

  if (config.clientName) {
    headers["X-Youtube-Client-Name"] = config.clientName;
  }
  if (config.clientVersion) {
    headers["X-Youtube-Client-Version"] = config.clientVersion;
  }
  if (config.visitorData) {
    headers["X-Goog-Visitor-Id"] = config.visitorData;
  }
  if (typeof config.pageCl === "number" && Number.isFinite(config.pageCl)) {
    headers["X-Youtube-Page-CL"] = String(config.pageCl);
  }
  if (config.pageLabel) {
    headers["X-Youtube-Page-Label"] = config.pageLabel;
  }

  return headers;
}

const GET_TRANSCRIPT_ENDPOINT_REGEX = /"getTranscriptEndpoint":\{"params":"([^"]+)"\}/;

function stringField(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function readBootstrap(html: string) {
  try {
    const config = extractYoutubeBootstrapConfig(html);
    if (!config || !isRecord(config.INNERTUBE_CONTEXT)) return null;
    const context = config.INNERTUBE_CONTEXT;
    const client = isRecord(context.client) ? context.client : null;
    const name = config.INNERTUBE_CONTEXT_CLIENT_NAME;
    return {
      config,
      common: {
        apiKey: stringField(config.INNERTUBE_API_KEY),
        context,
        clientName: typeof name === "number" ? String(name) : stringField(name),
        visitorData: stringField(client?.visitorData),
        pageCl: typeof config.PAGE_CL === "number" ? config.PAGE_CL : null,
        pageLabel: stringField(config.PAGE_BUILD_LABEL),
      },
    };
  } catch {
    // An incomplete watch page can still supply caption tracks.
    return null;
  }
}

// The player and transcript endpoints use different versions and visitor-data precedence.
export function extractYoutubeiBootstrap(html: string) {
  const bootstrap = readBootstrap(html);
  if (!bootstrap) return null;
  const { common, config } = bootstrap;
  return {
    ...common,
    clientVersion: stringField(config.INNERTUBE_CLIENT_VERSION),
    xsrfToken: stringField(config.XSRF_TOKEN),
  };
}

export function extractYoutubeiTranscriptConfig(html: string): YoutubeTranscriptConfig | null {
  const bootstrap = readBootstrap(html);
  if (!bootstrap) return null;
  const { common, config } = bootstrap;
  const params = html.match(GET_TRANSCRIPT_ENDPOINT_REGEX)?.[1];
  if (!params || !common.apiKey) return null;
  return {
    ...common,
    apiKey: common.apiKey,
    params,
    visitorData: stringField(config.VISITOR_DATA) ?? common.visitorData,
    clientVersion: stringField(config.INNERTUBE_CONTEXT_CLIENT_VERSION),
  };
}

export const fetchTranscriptFromTranscriptEndpoint = async (
  fetchImpl: typeof fetch,
  {
    config,
    originalUrl,
  }: {
    config: YoutubeTranscriptConfig;
    originalUrl: string;
  },
): Promise<TranscriptPayload | null> => {
  const { context } = config;
  const existingClient = isRecord(context.client) ? context.client : {};
  const payload = {
    context: {
      ...context,
      client: {
        ...existingClient,
        originalUrl,
      },
    },
    params: config.params,
  };

  try {
    const headers = buildYoutubeiHeaders(originalUrl, config);

    const response = await fetchWithTimeout(
      fetchImpl,
      `https://www.youtube.com/youtubei/v1/get_transcript?key=${config.apiKey}`,
      {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      },
    );

    if (!response.ok) {
      return null;
    }

    return extractTranscriptFromTranscriptEndpoint(await response.json());
  } catch {
    return null;
  }
};

function getArrayProperty(object: unknown, path: string[]): unknown[] | null {
  let current: unknown = object;
  for (const key of path) {
    if (!(isRecord(current) && key in current)) {
      return null;
    }
    current = current[key];
  }
  return Array.isArray(current) ? current : null;
}

export const extractTranscriptFromTranscriptEndpoint = (
  data: unknown,
): TranscriptPayload | null => {
  const actions = getArrayProperty(data, ["actions"]);
  const segmentList = getArrayProperty(actions?.[0], [
    "updateEngagementPanelAction",
    "content",
    "transcriptRenderer",
    "content",
    "transcriptSearchPanelRenderer",
    "body",
    "transcriptSegmentListRenderer",
    "initialSegments",
  ]);
  if (!segmentList) return null;

  const lines: string[] = [];
  const segments: TranscriptSegment[] = [];
  for (const segment of segmentList) {
    const renderer = isRecord(segment) ? segment.transcriptSegmentRenderer : null;
    if (!isRecord(renderer)) continue;
    const runs = getArrayProperty(renderer, ["snippet", "runs"]);
    if (!runs) continue;
    const text = runs
      .map((run) => (isRecord(run) ? (stringField(run.text) ?? "") : ""))
      .join("")
      .trim();
    if (text.length > 0) {
      lines.push(text);
      const startMs = parseTimestampToMs(renderer.startMs);
      const durationMs = parseTimestampToMs(renderer.durationMs);
      if (startMs != null) {
        const endMs = durationMs != null ? startMs + durationMs : null;
        segments.push({
          startMs,
          endMs,
          text: text.replace(/\s+/g, " ").trim(),
        });
      }
    }
  }

  if (lines.length === 0) {
    return null;
  }

  return {
    text: lines.join("\n"),
    segments: segments.length > 0 ? segments : null,
  };
};
