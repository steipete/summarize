import { createReadStream, promises as fs, type ReadStream } from "node:fs";
import type { ServerResponse } from "node:http";
import path from "node:path";
import { encodeSseEvent } from "@steipete/summarize-core/runtime";
import { resolveValidSlideImagePath, type SlideExtractionResult } from "../slides/index.js";
import { type RouteContext, json } from "./server-http.js";
import type { Session } from "./server-session.js";
import { attachBufferedSseSession } from "./server-sse.js";
import { buildSlidesPayload } from "./server-summarize-events.js";
import { resolveHomeDir } from "./server-summarize-request.js";

function pipeSlideImage(res: ServerResponse, stream: ReadStream): void {
  if (res.destroyed) {
    stream.destroy();
    return;
  }
  res.on("close", () => {
    stream.destroy();
  });
  stream.on("error", () => {
    if (!res.writableEnded) res.end();
  });
  stream.pipe(res);
}

async function sendSlideImage(
  res: ServerResponse,
  filePath: string,
  cors: Record<string, string>,
  stable: boolean,
) {
  try {
    const stat = await fs.stat(filePath);
    res.writeHead(200, {
      "content-type": "image/png",
      "content-length": stat.size.toString(),
      "cache-control": stable ? "no-store" : "no-cache",
      ...(stable ? { "x-summarize-slide-ready": "1" } : {}),
      ...cors,
    });
    pipeSlideImage(res, createReadStream(filePath));
  } catch {
    json(res, 404, { ok: false, error: "not found" }, cors);
  }
}

export async function handleSessionRoutes(
  options: RouteContext & {
    pathname: string;

    port: number;
    sessions: Map<string, Session>;
    refreshSessions: Map<string, Session>;
  },
) {
  const { req, res, pathname, cors, env, port, sessions, refreshSessions } = options;

  if (req.method !== "GET") return false;

  const slidesMatch = pathname.match(/^\/v1\/summarize\/([^/]+)\/slides$/);
  if (slidesMatch) {
    const session = sessions.get(slidesMatch[1]);
    if (!session?.slides) {
      json(res, 200, { ok: false, error: "not found" }, cors);
      return true;
    }
    json(
      res,
      200,
      {
        ok: true,
        slides: buildSlidesPayload({
          slides: session.slides,
          port,
          transcriptTimedText: session.transcriptTimedText,
        }),
      },
      cors,
    );
    return true;
  }

  const slideImageMatch = pathname.match(/^\/v1\/summarize\/([^/]+)\/slides\/(\d+)$/);
  if (slideImageMatch) {
    const index = Number(slideImageMatch[2]);
    const slides = sessions.get(slideImageMatch[1])?.slides;
    const slide = Number.isFinite(index) && slides?.slides.find((item) => item.index === index);
    if (!slide) {
      json(res, 404, { ok: false, error: "not found" }, cors);
      return true;
    }
    await sendSlideImage(res, slide.imagePath, cors, false);
    return true;
  }

  const stableSlideImageMatch = pathname.match(/^\/v1\/slides\/([^/]+)\/(\d+)$/);
  if (stableSlideImageMatch) {
    const sourceId = stableSlideImageMatch[1];
    const index = Number(stableSlideImageMatch[2]);
    if (!sourceId || !Number.isFinite(index) || index <= 0) {
      json(res, 404, { ok: false, error: "not found" }, cors);
      return true;
    }

    const slidesRoot = path.resolve(resolveHomeDir(env), ".summarize", "slides");
    const slidesDir = path.join(slidesRoot, sourceId);
    const payloadPath = path.join(slidesDir, "slides.json");

    const resolveFromDisk = async (): Promise<string | null> => {
      const raw = await fs.readFile(payloadPath, "utf8").catch(() => null);
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as SlideExtractionResult;
          const slide = parsed?.slides?.find?.((item) => item?.index === index);
          if (slide?.imagePath) {
            const resolved = await resolveValidSlideImagePath(slidesDir, slide.imagePath);
            if (resolved) return resolved;
          }
        } catch {
          // A missing or incomplete manifest can still have extracted frames.
        }
      }
      const prefix = `slide_${String(index).padStart(4, "0")}`;
      const entries = await fs.readdir(slidesDir).catch(() => null);
      if (!entries) return null;
      let best: { filePath: string; mtimeMs: number } | null = null;
      for (const name of entries) {
        if (!name.startsWith(prefix) || !name.endsWith(".png")) continue;
        const resolved = await resolveValidSlideImagePath(slidesDir, name);
        if (!resolved) continue;
        const stat = await fs.stat(resolved).catch(() => null);
        if (!stat?.isFile()) continue;
        const mtimeMs = stat.mtimeMs;
        if (!best || mtimeMs > best.mtimeMs) best = { filePath: resolved, mtimeMs };
      }
      return best?.filePath ?? null;
    };

    const filePath = await resolveFromDisk();
    if (!filePath) {
      const placeholder = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO3kq0cAAAAASUVORK5CYII=",
        "base64",
      );
      res.writeHead(200, {
        "content-type": "image/png",
        "content-length": placeholder.length.toString(),
        "cache-control": "no-store",
        "x-summarize-slide-ready": "0",
        ...cors,
      });
      res.end(placeholder);
      return true;
    }

    await sendSlideImage(res, filePath, cors, true);
    return true;
  }

  const eventsMatch = pathname.match(/^\/v1\/(summarize|refresh-free)\/([^/]+)\/events$/);
  if (eventsMatch) {
    const registry = eventsMatch[1] === "summarize" ? sessions : refreshSessions;
    const session = registry.get(eventsMatch[2]);
    if (!session) {
      json(res, 404, { ok: false, error: "not found" }, cors);
      return true;
    }
    attachBufferedSseSession({ res, cors, channel: session.summaryEvents });
    return true;
  }

  const slidesEventsMatch = pathname.match(/^\/v1\/summarize\/([^/]+)\/slides\/events$/);
  if (slidesEventsMatch) {
    const session = sessions.get(slidesEventsMatch[1]);
    if (!session?.slidesRequested) {
      json(res, 404, { ok: false, error: "not found" }, cors);
      return true;
    }

    const { buffer } = session.slideEvents;
    attachBufferedSseSession({
      res,
      cors,
      channel: session.slideEvents,
      afterReplay: () => {
        const hasSlidesEvent = buffer.some((entry) => entry.event.event === "slides");
        if (!hasSlidesEvent && session.slides) {
          res.write(
            encodeSseEvent({
              // i18n-ignore: SSE event identifier; payload descriptors render in the client.
              event: "slides",
              data: buildSlidesPayload({
                slides: session.slides,
                port,
                transcriptTimedText: session.transcriptTimedText,
              }),
            }),
          );
        }

        const hasStatusEvent = buffer.some((entry) => entry.event.event === "status");
        if (!hasStatusEvent && session.slidesLastStatus) {
          res.write(
            encodeSseEvent({
              // i18n-ignore: SSE event identifier; replayed payload was already prepared.
              event: "status",
              data: session.slidesLastStatus,
            }),
          );
        }
      },
    });
    return true;
  }

  return false;
}
