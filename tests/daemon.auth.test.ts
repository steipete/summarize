import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startTestDaemon } from "./helpers/daemon.js";

describe("daemon auth", () => {
  it("accepts any configured token in v2 config", async () => {
    const home = mkdtempSync(join(tmpdir(), "summarize-daemon-auth-"));
    const primaryToken = "test-token-primary-1234";
    const secondaryToken = "test-token-secondary-5678";
    const { port, stop } = await startTestDaemon({
      env: { HOME: home },
      token: primaryToken,
      tokens: [primaryToken, secondaryToken],
    });

    try {
      const primaryRes = await fetch(`http://127.0.0.1:${port}/v1/ping`, {
        headers: { Authorization: `Bearer ${primaryToken}` },
      });
      expect(primaryRes.status).toBe(200);

      const secondaryRes = await fetch(`http://127.0.0.1:${port}/v1/ping`, {
        headers: { Authorization: `Bearer ${secondaryToken}` },
      });
      expect(secondaryRes.status).toBe(200);

      const invalidRes = await fetch(`http://127.0.0.1:${port}/v1/ping`, {
        headers: { Authorization: "Bearer invalid-token-123456" },
      });
      expect(invalidRes.status).toBe(401);
    } finally {
      await stop();
    }
  });
});
