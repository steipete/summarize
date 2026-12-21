import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startTestDaemon } from "./helpers/daemon.js";

async function waitForMarker(markerPath: string, expected: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (existsSync(markerPath) && readFileSync(markerPath, "utf8").trim() === expected) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${expected} marker`);
}

describe("daemon agent disconnect", () => {
  it("cancels CLI-backed SSE and JSON agent processes", async () => {
    const home = mkdtempSync(join(tmpdir(), "summarize-daemon-agent-disconnect-"));
    const markerPath = join(home, "marker.txt");
    const cliPath = join(home, "fake-openclaw.cjs");
    writeFileSync(
      cliPath,
      `#!/usr/bin/env node
const fs = require("node:fs");
const marker = process.env.CANCEL_MARKER;
process.on("SIGTERM", () => {
  fs.writeFileSync(marker, "interrupted");
  process.exit(0);
});
fs.writeFileSync(marker, "started");
setTimeout(() => {
  fs.writeFileSync(marker, "completed");
  process.stdout.write('{"result":{"payloads":[{"text":"late"}]}}\\n');
}, 10000);
`,
      { mode: 0o700 },
    );
    chmodSync(cliPath, 0o700);

    const token = "test-agent-disconnect-token";
    const { port, stop } = await startTestDaemon({
      env: { HOME: home, OPENCLAW_PATH: cliPath, CANCEL_MARKER: markerPath },
      token,
      tokens: [token],
    });

    const disconnect = async (accept?: string) => {
      rmSync(markerPath, { force: true });
      const requestController = new AbortController();
      const responsePromise = fetch(`http://127.0.0.1:${port}/v1/agent`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "content-type": "application/json",
          ...(accept ? { accept } : {}),
        },
        body: JSON.stringify({
          url: "https://example.com/disconnect",
          pageContent: "Disconnect context",
          messages: [{ role: "user", content: "Wait" }],
          model: "cli/openclaw/main",
        }),
        signal: requestController.signal,
      }).then(async (response) => ({ status: response.status, body: await response.text() }));
      await Promise.race([
        waitForMarker(markerPath, "started"),
        responsePromise.then(({ status, body }) => {
          throw new Error(`Agent request ended before the CLI started (${status}): ${body.trim()}`);
        }),
      ]);
      requestController.abort();
      await expect(responsePromise).rejects.toMatchObject({ name: "AbortError" });
      await waitForMarker(markerPath, "interrupted");
    };

    try {
      await disconnect();
      await disconnect("application/json");
    } finally {
      await stop();
    }
  }, 30_000);
});
