import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_MAX_CHARS } from "../apps/chrome-extension/src/lib/settings.js";
import {
  parseSummarizeRequest,
  SUMMARIZE_REQUEST_BODY_MAX_BYTES,
} from "../src/daemon/server-summarize-request.js";

function createJsonRequest(body: unknown): http.IncomingMessage {
  const req = Readable.from([JSON.stringify(body)]) as http.IncomingMessage;
  req.headers = {};
  return req;
}

function createResponse(): http.ServerResponse {
  return {
    writeHead: vi.fn(),
    end: vi.fn(),
  } as unknown as http.ServerResponse;
}

const resolveToolPath = (binary: string) => (binary === "tesseract" ? "/usr/bin/tesseract" : null);

const configHomes: string[] = [];

function createConfigHome(slides: Record<string, unknown>) {
  const home = mkdtempSync(join(tmpdir(), "summarize-daemon-slides-"));
  configHomes.push(home);
  mkdirSync(join(home, ".summarize"));
  writeFileSync(join(home, ".summarize", "config.json"), JSON.stringify({ slides }));
  return home;
}

afterEach(() => {
  for (const home of configHomes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("parseSummarizeRequest diarization", () => {
  it("rejects the retired provider before starting an unlabelled extraction", async () => {
    const res = createResponse();
    const parsed = await parseSummarizeRequest({
      req: createJsonRequest({ url: "https://example.com/audio.mp3", diarize: " OpenAI " }),
      res,
      cors: {},
      env: {},
      resolveToolPath,
    });
    expect(parsed).toBeNull();
    expect(res.writeHead).toHaveBeenCalledWith(400, expect.anything());
    expect(res.end).toHaveBeenCalledWith(expect.stringMatching(/elevenlabs/i));
  });
  it("preserves a supported provider alongside unrelated invalid overrides", async () => {
    const parsed = await parseSummarizeRequest({
      req: createJsonRequest({
        url: "https://example.com/audio.mp3",
        diarize: "auto",
        embeddedVideo: "unknown",
      }),
      res: createResponse(),
      cors: {},
      env: {},
      resolveToolPath,
    });
    expect(parsed?.overrides).toMatchObject({
      transcriptDiarization: "auto",
      embeddedVideoMode: null,
    });
  });
});

describe("parseSummarizeRequest slides settings", () => {
  it.each([
    {
      name: "inherits numeric defaults and keeps OCR off when the browser omits slidesOcr",
      config: { max: 12, minDuration: 3, ocr: true, dir: "/tmp/elsewhere" },
      fields: {},
      toolsAvailable: true,
      expected: { ocr: false, maxSlides: 12, minDurationSeconds: 3, autoTuneThreshold: true },
    },
    {
      name: "preserves explicit request overrides including false and zero",
      config: { max: 12, minDuration: 3, ocr: true, sceneThreshold: 0.2 },
      fields: { slidesOcr: false, slidesMax: 2, slidesMinDuration: 0, slidesSceneThreshold: 0.5 },
      toolsAvailable: true,
      expected: {
        ocr: false,
        maxSlides: 2,
        minDurationSeconds: 0,
        sceneThreshold: 0.5,
        autoTuneThreshold: false,
      },
    },
    {
      name: "honors the browser OCR opt-in when config disables CLI OCR",
      config: { ocr: false, max: 12 },
      fields: { slidesOcr: true },
      toolsAvailable: true,
      expected: { ocr: true, maxSlides: 12 },
    },
    {
      name: "disables requested OCR when tesseract is unavailable",
      config: { ocr: true, max: 12 },
      fields: { slidesOcr: true },
      toolsAvailable: false,
      expected: { ocr: false, maxSlides: 12 },
    },
  ])("$name", async ({ config, fields, toolsAvailable, expected }) => {
    const home = createConfigHome(config);
    const parsed = await parseSummarizeRequest({
      req: createJsonRequest({ url: "https://example.com/video.mp4", slides: true, ...fields }),
      res: createResponse(),
      cors: {},
      env: { HOME: home },
      resolveToolPath: toolsAvailable ? resolveToolPath : () => null,
    });
    expect(parsed?.slidesSettings).toMatchObject({
      enabled: true,
      outputDir: join(home, ".summarize", "slides"),
      ...expected,
    });
  });

  it("inherits an explicit configured scene threshold and reloads config between requests", async () => {
    const home = createConfigHome({ max: 12, sceneThreshold: 0.2 });
    for (const maxSlides of [12, 9]) {
      writeFileSync(
        join(home, ".summarize", "config.json"),
        JSON.stringify({ slides: { max: maxSlides, sceneThreshold: 0.2 } }),
      );
      const parsed = await parseSummarizeRequest({
        req: createJsonRequest({ url: "https://example.com/video.mp4", slides: true }),
        res: createResponse(),
        cors: {},
        env: { HOME: home },
        resolveToolPath,
      });
      expect(parsed?.slidesSettings).toMatchObject({
        maxSlides,
        sceneThreshold: 0.2,
        autoTuneThreshold: false,
      });
    }
  });

  it.each([{}, { slides: false }])(
    "does not enable unrequested slides from config: %o",
    async (fields) => {
      const home = createConfigHome({ enabled: true, ocr: true, max: 12 });
      const parsed = await parseSummarizeRequest({
        req: createJsonRequest({ url: "https://example.com/video.mp4", ...fields }),
        res: createResponse(),
        cors: {},
        env: { HOME: home },
        resolveToolPath,
      });
      expect(parsed?.slidesSettings).toBeNull();
    },
  );

  it("accepts the largest extension page-text payload plus JSON overhead", async () => {
    const body = {
      url: "https://example.com/article",
      mode: "page",
      text: "x".repeat(MAX_MAX_CHARS),
      maxCharacters: MAX_MAX_CHARS,
    };
    const serializedBytes = Buffer.byteLength(JSON.stringify(body));

    expect(serializedBytes).toBeGreaterThan(2_000_000);
    expect(serializedBytes).toBeLessThanOrEqual(SUMMARIZE_REQUEST_BODY_MAX_BYTES);

    const parsed = await parseSummarizeRequest({
      req: createJsonRequest(body),
      res: createResponse(),
      cors: {},
      env: { HOME: "/home/alice" },
      resolveToolPath,
    });

    expect(parsed?.textContent).toHaveLength(MAX_MAX_CHARS);
    expect(parsed?.maxCharacters).toBe(MAX_MAX_CHARS);
  });

  it("keeps daemon-requested slide output under the user Summarize directory", async () => {
    for (const slidesDir of ["/tmp/attacker-slides", "../../attacker-slides", "nested/slides"]) {
      const parsed = await parseSummarizeRequest({
        req: createJsonRequest({
          url: "https://example.com/video.mp4",
          mode: "url",
          slides: true,
          slidesDir,
        }),
        res: createResponse(),
        cors: {},
        env: { HOME: "/home/alice" },
        resolveToolPath,
      });

      expect(parsed).not.toBeNull();
      expect(parsed?.slidesSettings?.outputDir).toBe("/home/alice/.summarize/slides");
    }
  });

  it("still honors non-path slide options from daemon requests", async () => {
    const parsed = await parseSummarizeRequest({
      req: createJsonRequest({
        url: "https://example.com/video.mp4",
        mode: "url",
        slides: true,
        slidesOcr: true,
        slidesMax: 3,
        slidesMinDuration: 4,
        slidesSceneThreshold: 0.5,
      }),
      res: createResponse(),
      cors: {},
      env: { HOME: "/home/alice" },
      resolveToolPath,
    });

    expect(parsed?.slidesSettings).toMatchObject({
      enabled: true,
      ocr: true,
      outputDir: "/home/alice/.summarize/slides",
      maxSlides: 3,
      minDurationSeconds: 4,
      sceneThreshold: 0.5,
    });
  });

  it.each([
    [{ slides: "" }, /Unsupported --slides:/],
    [{ slidesOcr: " " }, /Unsupported --slides-ocr:/],
    [{ slidesMax: "bogus" }, /Unsupported --slides-max: bogus/],
    [{ slides: false, slidesSceneThreshold: 2 }, /Unsupported --slides-scene-threshold: 2/],
    [{ slidesMax: true }, /Unsupported --slides-max: true/],
    [{ slidesSceneThreshold: [0.5] }, /Unsupported --slides-scene-threshold: 0.5/],
    [{ slidesMinDuration: false }, /Unsupported --slides-min-duration: false/],
    [{ slides: "bogus" }, /Unsupported --slides: bogus/],
    [{ slides: 1 }, /Unsupported --slides: 1/],
    [{ slidesOcr: "bogus" }, /Unsupported --slides-ocr: bogus/],
    [{ slides: true, slidesMax: "bogus" }, /Unsupported --slides-max: bogus/],
    [{ slides: true, slidesSceneThreshold: 2 }, /Unsupported --slides-scene-threshold: 2/],
    [{ slides: true, slidesMinDuration: -1 }, /Unsupported --slides-min-duration: -1/],
  ])("rejects invalid slide option %o with a 400 response", async (fields, errorPattern) => {
    for (const toolsAvailable of [true, false]) {
      const writeHead = vi.fn();
      const end = vi.fn();
      const res = { writeHead, end } as unknown as http.ServerResponse;

      const parsed = await parseSummarizeRequest({
        req: createJsonRequest({
          url: "https://example.com/video.mp4",
          mode: "url",
          ...fields,
        }),
        res,
        cors: {},
        env: { HOME: "/home/alice" },
        resolveToolPath: toolsAvailable ? resolveToolPath : () => null,
      });

      expect(parsed).toBeNull();
      expect(writeHead).toHaveBeenCalledWith(400, expect.any(Object));
      const body = JSON.parse(String(end.mock.calls[0]?.[0])) as { ok?: boolean; error?: string };
      expect(body.ok).toBe(false);
      expect(body.error).toMatch(errorPattern);
    }
  });
});
