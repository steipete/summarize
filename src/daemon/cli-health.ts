import { fetchDownload } from "@steipete/summarize-core/content/download";
import { CliError } from "../locale.js";
import { DAEMON_HOST } from "./constants.js";

export async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function probe(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  idleMs: number,
): Promise<Response> {
  const response = await fetchDownload((signal) => fetchImpl(url, { ...init, signal }), { idleMs });
  void response.body?.cancel().catch(() => {});
  return response;
}

export async function waitForHealth({
  fetchImpl,
  port,
  timeoutMs,
}: {
  fetchImpl: typeof fetch;
  port: number;
  timeoutMs: number;
}): Promise<void> {
  const url = `http://${DAEMON_HOST}:${port}/health`;
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const remainingMs = timeoutMs - (Date.now() - startedAt);
    try {
      if ((await probe(fetchImpl, url, { method: "GET" }, remainingMs)).ok) return;
    } catch {
      // Retry until the deadline.
    }
    const pauseMs = Math.min(200, timeoutMs - (Date.now() - startedAt));
    if (pauseMs <= 0) break;
    await sleep(pauseMs);
  }
  throw new CliError("service.healthUnreachable", { address: url });
}

export async function waitForHealthWithRetries(
  fetchImpl: typeof fetch,
  port: number,
  operation: "install" | "restart",
): Promise<void> {
  const attempts = operation === "install" ? 5 : 3;
  const timeoutMs = operation === "install" ? 5000 : 15000;
  for (let attempt = 0; ; attempt++) {
    try {
      await waitForHealth({ fetchImpl, port, timeoutMs });
      return;
    } catch (error) {
      if (attempt + 1 === attempts) throw error;
      await sleep(Math.round(500 * 1.6 ** attempt));
    }
  }
}

type AuthResult = "ok" | "rejected" | "timeout" | "unavailable";

export async function checkAuth({
  fetchImpl,
  token,
  port,
  timeoutMs = 1000,
}: {
  fetchImpl: typeof fetch;
  token: string;
  port: number;
  timeoutMs?: number;
}): Promise<AuthResult> {
  try {
    const response = await probe(
      fetchImpl,
      `http://${DAEMON_HOST}:${port}/v1/ping`,
      { headers: { Authorization: `Bearer ${token}` } },
      timeoutMs,
    );
    if (response.ok) return "ok";
    return response.status === 401 || response.status === 403 ? "rejected" : "unavailable";
  } catch (error) {
    return error instanceof Error && error.name === "TimeoutError" ? "timeout" : "unavailable";
  }
}

export async function checkAuthWithRetries(
  fetchImpl: typeof fetch,
  port: number,
  token: string,
  timeoutMs = 5000,
): Promise<AuthResult> {
  let result: AuthResult = "unavailable";
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt > 0) await sleep(Math.round(400 * 1.4 ** (attempt - 1)));
    const attemptResult = await checkAuth({ fetchImpl, token, port, timeoutMs });
    if (attemptResult === "ok") return "ok";
    if (attemptResult === "rejected" || result === "unavailable") result = attemptResult;
  }
  return result;
}
