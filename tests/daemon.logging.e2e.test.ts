import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createFakeCodex, startTestDaemon } from "./helpers/daemon.js";

const PUBLIC_TEST_URL = "http://93.184.216.34/article";

describe("daemon logging", () => {
  it("logs extended content only when requested", async () => {
    const home = mkdtempSync(join(tmpdir(), "summarize-daemon-logging-"));
    const token = "test-token-logging-123";
    const codexPath = createFakeCodex(home);

    const configDir = join(home, ".summarize");
    const logPath = join(configDir, "logs", "daemon.jsonl");
    mkdirSync(configDir, { recursive: true });
    writeFileSync(
      join(configDir, "config.json"),
      JSON.stringify(
        {
          logging: {
            enabled: true,
            level: "debug",
            format: "json",
            file: "~/.summarize/logs/daemon.jsonl",
            maxMb: 1,
            maxFiles: 1,
          },
        },
        null,
        2,
      ),
      "utf8",
    );

    const fetchImpl = async () => {
      const html = "<!doctype html><html><head><title>Ok</title></head><body>Hello</body></html>";
      return new Response(html, {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    };

    const pendingDone = new Map<string, { resolve: () => void; reject: (err: Error) => void }>();
    const doneSessions = new Set<string>();
    const errorSessions = new Map<string, string>();

    const waitForDone = async (sessionId: string) =>
      await new Promise<void>((resolve, reject) => {
        const error = errorSessions.get(sessionId);
        if (error) {
          reject(new Error(error));
          return;
        }
        if (doneSessions.has(sessionId)) {
          resolve();
          return;
        }
        pendingDone.set(sessionId, { resolve, reject });
      });

    const { port, stop } = await startTestDaemon({
      env: {
        HOME: home,
        SUMMARIZE_MODEL: "cli/codex",
        SUMMARIZE_CLI_CODEX: codexPath,
      },
      fetchImpl: fetchImpl as typeof fetch,
      token,
      onSessionEvent: (event, sessionId) => {
        if (event.event === "error") {
          errorSessions.set(sessionId, event.data.message);
          const pending = pendingDone.get(sessionId);
          pendingDone.delete(sessionId);
          pending?.reject(new Error(event.data.message));
          return;
        }
        if (event.event === "done") {
          doneSessions.add(sessionId);
          const pending = pendingDone.get(sessionId);
          pendingDone.delete(sessionId);
          pending?.resolve();
        }
      },
    });

    try {
      const run = async (includeContent: boolean) => {
        const res = await fetch(`http://127.0.0.1:${port}/v1/summarize`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            url: PUBLIC_TEST_URL,
            title: "Example",
            model: "cli/codex",
            length: "short",
            language: "auto",
            mode: "url",
            diagnostics: includeContent ? { includeContent: true } : undefined,
          }),
        });
        const json = (await res.json()) as { ok: boolean; id?: string };
        expect(res.ok).toBe(true);
        expect(json.ok).toBe(true);
        expect(json.id).toBeTruthy();
        const id = json.id as string;
        await waitForDone(id);
        return id;
      };

      const extendedId = await run(true);
      const minimalId = await run(false);

      const readLogEntries = () => {
        try {
          return readFileSync(logPath, "utf8")
            .trim()
            .split(/\n+/)
            .filter(Boolean)
            .map((line) => JSON.parse(line) as Record<string, unknown>);
        } catch {
          return [];
        }
      };

      const waitForDoneLog = async (requestId: string) => {
        const deadline = Date.now() + 2_000;
        while (Date.now() < deadline) {
          const lines = readLogEntries();
          const entry = lines.find(
            (line) => line.event === "summarize.done" && line.requestId === requestId,
          );
          if (entry) return entry;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        return null;
      };

      const doneExtended = await waitForDoneLog(extendedId);
      const doneMinimal = await waitForDoneLog(minimalId);

      expect(doneExtended).toBeTruthy();
      expect(doneMinimal).toBeTruthy();
      expect(doneExtended?.summary).toContain(PUBLIC_TEST_URL);
      expect(doneExtended?.extracted).toBeTruthy();
      expect(doneMinimal?.summary).toBeUndefined();
      expect(doneMinimal?.extracted).toBeUndefined();
      expect(doneExtended?._meta).toMatchObject({
        name: "daemon.summarize",
        parentNames: ["summarize-daemon"],
        logLevelId: 3,
        logLevelName: "INFO",
      });
    } finally {
      await stop();
    }
  }, 20_000);
});
