import { CliError } from "../locale.js";
import { DAEMON_HOST } from "./constants.js";

export async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

const DAEMON_AUTH_PROBE_MS = 1000;

async function fetchWithDeadline(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(0, timeoutMs));
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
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
      const res = await fetchWithDeadline(fetchImpl, url, { method: "GET" }, remainingMs);
      if (res.ok) return;
      void res.body?.cancel().catch(() => {});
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

export async function checkAuth({
  fetchImpl,
  token,
  port,
  timeoutMs = DAEMON_AUTH_PROBE_MS,
}: {
  fetchImpl: typeof fetch;
  token: string;
  port: number;
  timeoutMs?: number;
}): Promise<boolean> {
  try {
    const res = await fetchWithDeadline(
      fetchImpl,
      `http://${DAEMON_HOST}:${port}/v1/ping`,
      { headers: { Authorization: `Bearer ${token}` } },
      timeoutMs,
    );
    if (!res.ok) void res.body?.cancel().catch(() => {});
    return res.ok;
  } catch {
    return false;
  }
}

export async function checkAuthWithRetries(
  fetchImpl: typeof fetch,
  port: number,
  token: string,
  timeoutMs = DAEMON_AUTH_PROBE_MS,
): Promise<boolean> {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt > 0) await sleep(Math.round(400 * 1.4 ** (attempt - 1)));
    if (await checkAuth({ fetchImpl, token, port, timeoutMs })) return true;
  }
  return false;
}
