import { CliError } from "../locale.js";
import { DAEMON_HOST } from "./constants.js";

export async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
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
    try {
      const res = await fetchImpl(url, { method: "GET" });
      if (res.ok) return;
    } catch {
      // Retry until the deadline.
    }
    await sleep(200);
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
}: {
  fetchImpl: typeof fetch;
  token: string;
  port: number;
}): Promise<boolean> {
  try {
    const res = await fetchImpl(`http://${DAEMON_HOST}:${port}/v1/ping`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function checkAuthWithRetries(
  fetchImpl: typeof fetch,
  port: number,
  token: string,
): Promise<boolean> {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt > 0) await sleep(Math.round(400 * 1.4 ** (attempt - 1)));
    if (await checkAuth({ fetchImpl, token, port })) return true;
  }
  return false;
}
