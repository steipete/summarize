export type BilibiliPageVideo = { url: string; bvid: string; part: number };

export type BrowserBilibiliTranscript =
  | {
      ok: true;
      url: string;
      text: string;
      transcriptTimedText: string;
      truncated: boolean;
      durationSeconds: number | null;
      language: string;
      generated: boolean;
      skipped?: string;
    }
  | { ok: false; reason: "failed" | "stale" | "blocked"; error: string };

export function parseBilibiliPageVideo(value: string): BilibiliPageVideo | null {
  try {
    const url = new URL(value);
    if (
      !["https:", "http:"].includes(url.protocol) ||
      !["www.bilibili.com", "bilibili.com"].includes(url.hostname) ||
      url.username ||
      url.password ||
      url.port
    ) {
      return null;
    }
    const bvid = url.pathname.match(
      /^\/(?:[a-z]{2}(?:-[A-Za-z]+)?\/)?video\/(BV[\da-zA-Z]{10})\/?$/,
    )?.[1];
    const parts = url.searchParams.getAll("p");
    const part = parts.length === 0 ? 1 : Number(parts[0]);
    if (
      !bvid ||
      parts.length > 1 ||
      (parts.length > 0 && !/^[1-9]\d*$/.test(parts[0] ?? "")) ||
      !Number.isSafeInteger(part) ||
      part < 1
    ) {
      return null;
    }
    return { url: url.href, bvid, part };
  } catch {
    return null;
  }
}

// Chrome serializes this function for MAIN-world injection; keep its helpers local.
export async function fetchBilibiliPageTranscript(
  expected: BilibiliPageVideo,
  maxChars: number,
): Promise<BrowserBilibiliTranscript> {
  const object = (value: unknown): Record<string, unknown> | null =>
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  const currentPageMatches = () => {
    const current = new URL(location.href);
    const expectedUrl = new URL(expected.url);
    return (
      current.origin === expectedUrl.origin &&
      current.pathname === expectedUrl.pathname &&
      current.searchParams.getAll("p").length <= 1 &&
      (current.searchParams.get("p") ?? "1") === String(expected.part)
    );
  };
  let blocked = false;
  const failure = (error: string): BrowserBilibiliTranscript => ({
    ok: false,
    reason: !currentPageMatches() ? "stale" : blocked ? "blocked" : "failed",
    error,
  });
  const deadline = Date.now() + 10_000;
  type RequestError = { error: string; tryAlternate?: boolean; refresh?: boolean };
  const loadJson = async (
    url: string,
    credentials: RequestCredentials,
    budgetShares = 1,
  ): Promise<{ json: Record<string, unknown> } | RequestError> => {
    if (!currentPageMatches()) return { error: "video changed" };
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { error: "timeout" };
    // Reserve time for the next player endpoint or caption track.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), remaining / budgetShares);
    try {
      const response = await fetch(url, {
        credentials,
        redirect: "error",
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        blocked = response.status === 412 || response.status === 429;
        return {
          error: `HTTP ${response.status}`,
          tryAlternate: response.status === 403 || response.status >= 500,
          refresh: [401, 403, 404, 410].includes(response.status),
        };
      }
      // Bound decoded JSON as it arrives, including responses without a Content-Length.
      const reader = response.body?.getReader();
      if (!reader) return { error: "invalid JSON" };
      const decoder = new TextDecoder();
      let raw = "";
      try {
        while (true) {
          const { done, value } = await reader.read();
          raw += decoder.decode(value, { stream: !done });
          if (raw.length > 4_000_000) {
            void reader.cancel().catch(() => {});
            return { error: "response too large" };
          }
          if (done) break;
        }
      } finally {
        reader.releaseLock();
      }
      if (!currentPageMatches()) return { error: "video changed" };
      try {
        const json = object(JSON.parse(raw));
        if (typeof json?.code === "number" && [-352, -412, -509, -799].includes(json.code)) {
          blocked = true;
          return { error: `API code ${json.code}` };
        }
        return json ? { json } : { error: "unexpected JSON" };
      } catch {
        return { error: "invalid JSON" };
      }
    } catch {
      // Fetch errors can contain the entire signed URL. Keep only fixed diagnostics.
      return { error: controller.signal.aborted ? "timeout" : "network", tryAlternate: true };
    } finally {
      clearTimeout(timer);
    }
  };
  const findPart = (video: Record<string, unknown> | null) => {
    if (video?.bvid !== expected.bvid || !Array.isArray(video.pages)) return null;
    const page = video.pages.map(object).find((entry) => entry?.page === expected.part);
    const cid = page?.cid;
    if (typeof cid !== "number" || !Number.isSafeInteger(cid) || cid <= 0) return null;
    const duration = page?.duration;
    return {
      cid,
      aid: video.aid,
      speech: page?.asr_language,
      durationSeconds:
        typeof duration === "number" && Number.isFinite(duration) && duration > 0 ? duration : null,
    };
  };
  const apiError = (code: unknown) =>
    typeof code === "number" ? `API code ${code}` : "unexpected JSON";
  const languageCode = (value: unknown) => {
    if (typeof value !== "string") return null;
    try {
      // The player reports speech as ISO 639-3 (e.g. cmn) and captions as tags (zh-Hans).
      const code = new Intl.Locale(value.replace(/^ai-/i, "")).language;
      return code === "und" ? null : (code ?? null);
    } catch {
      return null;
    }
  };
  const rankTracks = (subtitles: unknown[], speech: string | null) => {
    const originalLanguages = new Set<string>();
    const tracks = subtitles.flatMap((value) => {
      const track = object(value);
      if (typeof track?.lan !== "string" || !/^[a-z0-9-]{1,35}$/i.test(track.lan)) return [];
      const translated = track.ai_type === 1 || track.ai_type === "1";
      const generated =
        /^ai-/i.test(track.lan) || track.type === 1 || track.type === "1" || translated;
      const code = languageCode(track.lan);
      // ai_type 0 distinguishes original AI captions from translations only on AI tracks.
      if (generated && (track.ai_type === 0 || track.ai_type === "0") && code) {
        originalLanguages.add(code);
      }
      return [{ rawUrl: track.subtitle_url, language: track.lan, code, generated, translated }];
    });
    const spoken = speech ?? (originalLanguages.size === 1 ? [...originalLanguages][0] : null);
    const priority = (track: (typeof tracks)[number]) => {
      if (spoken && track.code === spoken && !track.translated) return 0;
      return track.code === "en" ? 1 : 2;
    };
    return tracks.sort(
      (left, right) =>
        Number(left.generated) - Number(right.generated) || priority(left) - priority(right),
    );
  };
  const captionUrl = (
    raw: unknown,
    partId: string | null,
    requirePart: boolean,
  ): { url: string } | RequestError => {
    if (typeof raw !== "string" || !raw.trim()) return { error: "missing URL", refresh: true };
    let url: URL;
    try {
      url = new URL(raw, "https://www.bilibili.com");
    } catch {
      return { error: "invalid URL" };
    }
    if (url.protocol === "http:" && !url.port) url.protocol = "https:";
    if (url.protocol !== "https:" || url.username || url.password || url.port) {
      return { error: "unsafe URL" };
    }
    if (
      ![
        "aisubtitle.hdslb.com",
        "i0.hdslb.com",
        "i1.hdslb.com",
        "i2.hdslb.com",
        "subtitle.bilibili.com",
      ].includes(url.hostname)
    ) {
      return { error: "blocked host" };
    }
    // Original AI objects can encode aid + cid immediately before a fixed-length digest.
    // The alternate inventory can echo the right CID but supply a different video's track.
    const embedded = url.pathname.match(
      /^\/bfs\/ai_subtitle\/prod\/(\d+)[a-f\d]{32}(?:\.json)?$/i,
    )?.[1];
    if (embedded && partId && embedded !== partId) return { error: "part mismatch" };
    if (requirePart && (!partId || !embedded)) return { error: "unverified part" };
    return { url: url.href };
  };
  const readCaptions = (payload: Record<string, unknown>) => {
    const body = payload.body;
    if (!Array.isArray(body)) return { error: "missing body" } as const;
    const cues = body.flatMap((value) => {
      const cue = object(value);
      if (
        typeof cue?.from !== "number" ||
        !Number.isFinite(cue.from) ||
        cue.from < 0 ||
        typeof cue.to !== "number" ||
        !Number.isFinite(cue.to) ||
        cue.to <= cue.from ||
        typeof cue.content !== "string"
      ) {
        return [];
      }
      const text = cue.content.replace(/\s+/g, " ").trim();
      return text ? [{ from: cue.from, to: cue.to, text }] : [];
    });
    if (cues.length === 0) return { error: "no valid cues" } as const;
    cues.sort((left, right) => left.from - right.from);
    const timed = cues
      .map((cue) => {
        const seconds = Math.floor(cue.from);
        const minutes = Math.floor(seconds / 60);
        return `[${minutes}:${String(seconds % 60).padStart(2, "0")}] ${cue.text}`;
      })
      .join("\n");
    const limit = Math.max(0, Math.floor(maxChars));
    const clamp = (text: string) =>
      text.length <= limit
        ? text
        : `${text.slice(0, Math.max(0, limit - 13))}\n\n[TRUNCATED]`.slice(0, limit);
    const text = `Transcript:\n${timed}`;
    return { text: clamp(text), transcriptTimedText: clamp(timed), truncated: text.length > limit };
  };
  try {
    if (!currentPageMatches()) return failure("Bilibili video changed during caption retrieval.");
    const bvid = encodeURIComponent(expected.bvid);
    // The rendered page already has the part list, even when the view endpoint returns 412.
    const initial = object(Reflect.get(globalThis, "__INITIAL_STATE__"));
    let page = findPart(object(initial?.videoData));
    if (!page) {
      const view = await loadJson(
        `https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`,
        "include",
      );
      if ("error" in view) return failure(`Bilibili view: ${view.error}`);
      if (view.json.code !== 0) return failure(`Bilibili view: ${apiError(view.json.code)}`);
      page = findPart(object(view.json.data));
    }
    if (!page) {
      return failure("Could not resolve the current Bilibili video part.");
    }
    const cid = page.cid;
    const playerQuery = `?bvid=${bvid}&cid=${cid}`;
    let wbiFailure: string | null = null;
    const loadPlayer = () =>
      wbiFailure
        ? loadJson(`https://api.bilibili.com/x/player/v2${playerQuery}`, "include")
        : loadJson(`https://api.bilibili.com/x/player/wbi/v2${playerQuery}`, "include", 2);
    const attempted = new Set<string>();
    const failures = new Set<string>();
    const skipped = () => [...failures].slice(0, 10).join(", ");
    const failed = () => failure(`Bilibili captions: ${skipped()}`);
    const playerFailure = (reason: string) => {
      if (failures.size === 0) {
        const stage = wbiFailure ? `player v2 after WBI ${wbiFailure}` : "player";
        return failure(`Bilibili ${stage}: ${reason}`);
      }
      failures.add(`refresh=${reason}`);
      return failed();
    };
    // Refresh once after exhausting the list, and only try newly issued URLs.
    for (let pass = 0; pass < 2; pass++) {
      let metadata = await loadPlayer();
      // Both JSON endpoints use the active tab's session and the same part identity.
      if (
        !wbiFailure &&
        ("error" in metadata ? metadata.tryAlternate : metadata.json.code === -403)
      ) {
        wbiFailure = "error" in metadata ? metadata.error : apiError(metadata.json.code);
        metadata = await loadPlayer();
      }
      if ("error" in metadata) return playerFailure(metadata.error);
      if (metadata.json.code !== 0) return playerFailure(apiError(metadata.json.code));
      const data = object(metadata.json.data);
      if (data?.cid !== cid) return playerFailure("CID mismatch");
      if (data.bvid != null && data.bvid !== expected.bvid) return playerFailure("BVID mismatch");
      if (page.aid != null && data.aid != null && page.aid !== data.aid) {
        return playerFailure("AID mismatch");
      }
      const aid = page.aid ?? data.aid;
      const partId =
        typeof aid === "number" && Number.isSafeInteger(aid) && aid > 0 ? `${aid}${cid}` : null;
      const subtitles = object(data.subtitle)?.subtitles;
      if (!Array.isArray(subtitles)) return playerFailure("missing JSON caption list");
      if (subtitles.length === 0) {
        if (data.need_login_subtitle) return playerFailure("login required for captions");
        if (pass > 0) return playerFailure("empty caption list");
        return failure("No Bilibili caption tracks are available in this browser session.");
      }
      const tracks = rankTracks(
        subtitles,
        languageCode(data.asr_language) ?? languageCode(page.speech),
      );
      if (tracks.length !== subtitles.length) failures.add("invalid track language");
      let refresh = false;
      const downloads = tracks.flatMap((track) => {
        const target = captionUrl(track.rawUrl, partId, wbiFailure !== null);
        if ("error" in target) {
          failures.add(`${track.language}=${target.error}`);
          if (target.refresh) refresh = true;
          return [];
        }
        if (attempted.has(target.url)) return [];
        attempted.add(target.url);
        return [{ ...track, url: target.url }];
      });
      for (const [index, track] of downloads.entries()) {
        if (!currentPageMatches()) {
          return failure("Bilibili video changed during caption retrieval.");
        }
        if (Date.now() >= deadline) {
          failures.add("timeout");
          return failed();
        }
        const remaining = downloads.length - index + Number(refresh && pass === 0);
        const response = await loadJson(track.url, "omit", Math.min(remaining, 3));
        if ("error" in response) {
          failures.add(`${track.language}=${response.error}`);
          if (blocked) return failed();
          if (response.refresh) refresh = true;
          continue;
        }
        const captions = readCaptions(response.json);
        if ("error" in captions) {
          failures.add(`${track.language}=${captions.error}`);
          continue;
        }
        return {
          ok: true,
          url: expected.url,
          ...captions,
          durationSeconds: page.durationSeconds,
          language: track.language,
          generated: track.generated,
          ...(failures.size ? { skipped: skipped() } : {}),
        };
      }
      if (!refresh || Date.now() >= deadline) break;
    }
    return failed();
  } catch {
    return failure("Bilibili caption retrieval failed unexpectedly.");
  }
}
