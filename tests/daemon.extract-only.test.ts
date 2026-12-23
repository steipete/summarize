import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startTestDaemon } from "./helpers/daemon.js";

describe("daemon /v1/summarize extractOnly", () => {
  const origins = ["https://93.184.216.34", "http://192.168.1.20:8080"];
  it.each(origins)("keeps articles and resolves captions on %s", async (origin) => {
    const home = mkdtempSync(join(tmpdir(), "summarize-daemon-captions-"));
    const token = "test-token-123";
    const article = "This is the main text of an illustrated article. ".repeat(70).trim();
    const { port, stop } = await startTestDaemon({
      env: { HOME: home },
      token,
      fetchImpl: async (url) =>
        String(url).endsWith(".vtt")
          ? new Response("WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nShort clip.", {
              headers: { "content-type": "text/vtt" },
            })
          : new Response(
              `<article><p>${article}</p><video><track kind="captions" src="/clip.vtt"></video></article>`,
              { headers: { "content-type": "text/html" } },
            ),
    });
    try {
      for (const videoMode of ["auto", "transcript"]) {
        const response = await fetch(`http://127.0.0.1:${port}/v1/summarize`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({
            url: `${origin}/story`,
            mode: "url",
            extractOnly: true,
            noCache: true,
            videoMode,
          }),
        });
        expect(await response.json()).toMatchObject({
          ok: true,
          extracted: { content: videoMode === "auto" ? article : "Transcript:\nShort clip." },
        });
      }
    } finally {
      await stop();
    }
  });

  it("rejects extractOnly for page mode", async () => {
    const home = mkdtempSync(join(tmpdir(), "summarize-daemon-extract-only-"));
    const token = "test-token-123";

    const { port, stop } = await startTestDaemon({ env: { HOME: home }, token });
    try {
      const res = await fetch(`http://127.0.0.1:${port}/v1/summarize`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          url: "https://example.com",
          mode: "page",
          extractOnly: true,
        }),
      });

      const json = (await res.json()) as { error?: string };
      expect(res.status).toBe(400);
      expect(json.error).toMatch(/extractOnly requires mode=url/i);
    } finally {
      await stop();
    }
  });
});
