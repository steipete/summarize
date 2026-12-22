import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { runDaemonServer } from "../../src/daemon/server.js";

type ServerOptions = Parameters<typeof runDaemonServer>[0];

export async function startTestDaemon({
  token,
  tokens,
  env,
  fetchImpl = fetch,
  onSessionEvent,
}: Pick<ServerOptions, "env" | "onSessionEvent"> & {
  token: string;
  tokens?: string[];
  fetchImpl?: typeof fetch;
}) {
  const controller = new AbortController();
  const ready = Promise.withResolvers<number>();
  const base = { token, port: 0, env: {}, installedAt: new Date().toISOString() };
  const server = runDaemonServer({
    env,
    fetchImpl,
    config: tokens ? { ...base, version: 2, tokens } : { ...base, version: 1 },
    signal: controller.signal,
    onListening: ready.resolve,
    onSessionEvent,
  });
  void server.catch(ready.reject);
  return {
    port: await ready.promise,
    stop() {
      controller.abort();
      return server;
    },
  };
}

export function createFakeCodex(dir: string): string {
  const path = join(dir, "fake-codex.cjs");
  const script = `#!/usr/bin/env node
const fs = require("node:fs");
const output = process.argv.indexOf("--output-last-message");
const prompt = fs.readFileSync(0, "utf8");
const url = prompt.match(/^Source URL: (.*)$/m)?.[1].trim() ?? "";
if (output !== -1) fs.writeFileSync(process.argv[output + 1], "Summary for " + url);
console.log(JSON.stringify({ usage: { input_tokens: 1, output_tokens: 1 } }));
`;
  writeFileSync(path, script, { mode: 0o755 });
  return path;
}
