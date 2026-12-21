import type { CachedExtract } from "../cached-extract";
import type { ExtractResponse } from "../content-script-bridge";

export type ExtractLog = (event: string, detail?: Record<string, unknown>) => void;

export type ExtractorContext = {
  tabId: number;
  url: string;
  title: string | null;
  maxChars: number;
  minTextChars: number;
  token: string;
  allowDaemon?: boolean;
  noCache?: boolean;
  includeDiagnostics?: boolean;
  signal?: AbortSignal;
  fetchImpl: typeof fetch;
  daemonFetchImpl?: typeof fetch;
  extractFromTab: (
    tabId: number,
    maxCharacters: number,
    opts?: {
      timeoutMs?: number;
      inputMode?: "page" | "video" | null;
      log?: ExtractLog;
    },
  ) => Promise<{ ok: true; data: ExtractResponse & { ok: true } } | { ok: false; error: string }>;
  log: ExtractLog;
};

export type ExtractorResult = {
  extracted: ExtractResponse & { ok: true };
  source: "page" | "url";
  diagnostics?: CachedExtract["diagnostics"];
};

export type Extractor = {
  name: string;
  match: (ctx: ExtractorContext) => boolean;
  extract: (ctx: ExtractorContext) => Promise<ExtractorResult | null>;
};
