import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startTestDaemon } from "./helpers/daemon.js";

describe("daemon /v1/summarize extractOnly", () => {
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
