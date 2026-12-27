import { fetchDownload } from "@steipete/summarize-core/content/download";

export function fetchDaemonSnapshot(fetchImpl: typeof fetch, url: string, init: RequestInit = {}) {
  return fetchDownload((signal) => fetchImpl(url, { ...init, signal }), {
    idleMs: 5000,
    includeErrorBody: true,
  });
}

export function isDaemonTimeout(error: unknown) {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

export async function probeDaemon(
  fetchImpl: typeof fetch,
  url: string,
  options: { token?: string; readVersion?: boolean } = {},
) {
  const headers =
    options.token === undefined ? undefined : { Authorization: `Bearer ${options.token}` };
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetchDaemonSnapshot(fetchImpl, url, { headers });
      let version = "";
      if (options.readVersion && response.ok) {
        const json = (await response.json()) as { version?: unknown };
        if (typeof json.version === "string") version = json.version.trim();
      } else {
        void response.body?.cancel().catch(() => {});
      }
      return { ok: response.ok, status: response.status, statusText: response.statusText, version };
    } catch (err) {
      // i18n-ignore: Native fetch diagnostic used to select recovery behavior.
      const offline = err instanceof Error && err.message.toLowerCase() === "failed to fetch";
      if (attempt > 0 || !(offline || isDaemonTimeout(err))) throw err;
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
}
