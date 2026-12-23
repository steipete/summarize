import { extractBrowserHtmlContent } from "@steipete/summarize-core/content/browser-html";
import {
  getNetworkAddressFamily,
  isBlockedNetworkAddress,
  isBlockedNetworkHostname,
} from "@steipete/summarize-core/content/network-safety";

const MAX_HTML_BYTES = 8_000_000;
const MAX_REDIRECTS = 10;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

type PublicAddressRequestInit = RequestInit & {
  targetAddressSpace: "public";
};

async function readResponseText(response: Response): Promise<string> {
  if (!response.body) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > MAX_HTML_BYTES) {
      throw new Error("Linked page is too large to summarize in the browser.");
    }
    return text;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let byteLength = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      byteLength += value.byteLength;
      if (byteLength > MAX_HTML_BYTES) {
        await reader.cancel().catch(() => {});
        throw new Error("Linked page is too large to summarize in the browser.");
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join("");
  } finally {
    reader.releaseLock();
  }
}

export function isPublicBrowserUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    const hostname = url.hostname.toLowerCase();
    if (!hostname || isBlockedNetworkHostname(hostname)) return false;
    if (getNetworkAddressFamily(hostname) !== 0 && isBlockedNetworkAddress(hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

type FirefoxDns = {
  resolve(hostname: string): Promise<{ addresses: string[] }>;
};

async function checkBrowserAddress(
  rawUrl: string,
  redirected: boolean,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  const message = redirected
    ? "Browser extraction redirected to a non-public HTTP(S) URL."
    : "Browser extraction only supports public HTTP(S) URLs.";
  if (!isPublicBrowserUrl(rawUrl)) throw new Error(message);
  const hostname = new URL(rawUrl).hostname;
  if (import.meta.env?.BROWSER !== "firefox" || getNetworkAddressFamily(hostname)) return;

  const { browser } = globalThis as typeof globalThis & { browser?: { dns?: FirefoxDns } };
  if (!browser?.dns) throw new Error(message);
  const lookup = browser.dns.resolve(hostname);
  let onAbort: (() => void) | undefined;
  try {
    const result = signal
      ? await Promise.race([
          lookup,
          new Promise<never>((_, reject) => {
            onAbort = () => reject(signal.reason);
            signal.addEventListener("abort", onAbort, { once: true });
          }),
        ])
      : await lookup;
    if (!result.addresses?.length || result.addresses.some(isBlockedNetworkAddress)) {
      throw new Error(message);
    }
  } finally {
    if (onAbort) signal?.removeEventListener("abort", onAbort);
  }
}

export async function fetchBrowserResource(
  fetchImpl: typeof fetch,
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<{ response: Response; url: string }> {
  const request = typeof input === "string" || input instanceof URL ? null : input;
  let url = request?.url ?? String(input);
  let requestInit: PublicAddressRequestInit = { ...init, targetAddressSpace: "public" };
  if (import.meta.env?.BROWSER === "firefox") requestInit.redirect = "manual";

  for (let redirects = 0; ; redirects++) {
    const signal = requestInit.signal ?? request?.signal;
    await checkBrowserAddress(url, redirects > 0, signal);
    signal?.throwIfAborted();
    const response = await fetchImpl(redirects === 0 ? input : url, requestInit);
    const responseUrl = response.url || url;
    if (!isPublicBrowserUrl(responseUrl) || response.type === "opaqueredirect") {
      await response.body?.cancel().catch(() => {});
      throw new Error(
        "The browser could not verify the redirect. Use the final URL or the daemon.",
      );
    }
    if (!REDIRECT_STATUSES.has(response.status)) return { response, url: responseUrl };
    await response.body?.cancel().catch(() => {});
    if (redirects >= MAX_REDIRECTS)
      throw new Error("Browser extraction redirected too many times.");
    const location = response.headers.get("location");
    if (!location) throw new Error("Browser extraction received a redirect without a location.");
    const next = new URL(location, responseUrl);
    const method = (requestInit.method ?? request?.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD")
      throw new Error("Unsupported browser redirect method.");
    const headers = new Headers(requestInit.headers ?? request?.headers);
    if (next.origin !== new URL(url).origin) {
      for (const name of ["authorization", "proxy-authorization", "cookie", "cookie2"])
        headers.delete(name);
    }
    requestInit = {
      ...requestInit,
      method,
      headers,
      signal: requestInit.signal ?? request?.signal,
      credentials: requestInit.credentials ?? request?.credentials,
    };
    url = next.href;
  }
}

export async function fetchBrowserUrlContent(options: {
  url: string;
  maxCharacters: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}) {
  const { response, url: currentUrl } = await fetchBrowserResource(
    options.fetchImpl ?? globalThis.fetch.bind(globalThis),
    options.url,
    {
      headers: { Accept: "text/html,application/xhtml+xml;q=0.9,text/plain;q=0.8" },
      redirect: "manual",
      signal: options.signal,
    },
  );
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`.trim());
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (
    contentType &&
    !contentType.includes("text/html") &&
    !contentType.includes("application/xhtml+xml") &&
    !contentType.includes("text/plain")
  ) {
    throw new Error(`Unsupported linked content type: ${contentType.split(";")[0]}`);
  }
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_HTML_BYTES) {
    throw new Error("Linked page is too large to summarize in the browser.");
  }
  const html = await readResponseText(response);
  const content = await extractBrowserHtmlContent({
    html,
    url: currentUrl,
    maxCharacters: options.maxCharacters,
  });
  if (!content.text.trim()) throw new Error("No readable text found on the linked page.");
  return content;
}
