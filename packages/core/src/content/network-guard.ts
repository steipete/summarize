import { lookup as dnsLookup } from "node:dns/promises";
import { createRequire } from "node:module";
import { fetchWithDnsPinnedAddresses } from "./dns-pinned-fetch.js";
import {
  attachDnsPinnedAddresses,
  isNativeOrBoundGlobalFetch,
  markFetchAsDnsPinned,
  resolveDnsPinnedFetch,
  supportsDnsPinnedFetch,
} from "./fetch-capabilities.js";
import {
  getNetworkAddressFamily,
  isBlockedNetworkAddress,
  isBlockedNetworkHostname,
  isPrivateNetworkAddress,
  normalizeNetworkHostname,
} from "./network-safety.js";

export type NetworkLookupAddress = { address: string; family?: number };
export type NetworkLookup = (hostname: string) => Promise<NetworkLookupAddress[]>;

export class NetworkAddressError extends Error {}

type LookupCallback = (
  error: Error | null,
  address: string | NetworkLookupAddress[],
  family?: number,
) => void;
type UndiciAgentConstructor = new (options: {
  autoSelectFamily?: boolean;
  autoSelectFamilyAttemptTimeout?: number;
  connect: {
    lookup: (hostname: string, options: unknown, callback: LookupCallback) => void;
  };
}) => unknown;
type UndiciModule = { Agent: UndiciAgentConstructor; fetch: typeof fetch };

export type NetworkGuardOptions = {
  targetLabel: string;
  inputUrl?: string;
  lookup?: NetworkLookup;
  maxRedirects?: number;
  pinnedFetchImpl?: typeof fetch;
};

const DEFAULT_MAX_REDIRECTS = 10;
const inputOrigins = new WeakMap<typeof fetch, string>();
const require = createRequire(import.meta.url);

async function defaultLookup(hostname: string): Promise<NetworkLookupAddress[]> {
  return await dnsLookup(hostname, { all: true, verbatim: true });
}

function loadUndici(): UndiciModule {
  return require("undici") as UndiciModule;
}

function createPinnedDispatcher(addresses: NetworkLookupAddress[]): unknown {
  const { Agent } = loadUndici();
  const pinnedAddresses = addresses.map((entry) => ({
    address: entry.address,
    family: entry.family || getNetworkAddressFamily(entry.address) || 4,
  }));
  return new Agent({
    autoSelectFamily: true,
    autoSelectFamilyAttemptTimeout: 250,
    connect: {
      lookup: (_hostname, options, callback) => {
        if ((options as { all?: boolean } | undefined)?.all) {
          callback(null, pinnedAddresses);
          return;
        }
        const first = pinnedAddresses[0];
        callback(null, first?.address ?? "0.0.0.0", first?.family ?? 4);
      },
    },
  });
}

function isBunRuntime(): boolean {
  return typeof (process.versions as { bun?: string }).bun === "string";
}

function getInputUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function getMethod(input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): string {
  return (
    init?.method ?? (typeof input !== "string" && !(input instanceof URL) ? input.method : "GET")
  ).toUpperCase();
}

function getRedirectMode(
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1],
): RequestRedirect {
  return (
    init?.redirect ??
    (typeof input !== "string" && !(input instanceof URL) ? input.redirect : "follow") ??
    "follow"
  );
}

async function resolveNetworkTarget(
  rawUrl: string,
  {
    lookup = defaultLookup,
    targetLabel,
    inputUrl,
  }: {
    lookup?: NetworkLookup;
    targetLabel: string;
    inputUrl?: string;
  },
): Promise<{ url: URL; addresses: NetworkLookupAddress[] }> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(`${targetLabel} is invalid`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${targetLabel} must use http or https`);
  }
  const hostname = normalizeNetworkHostname(url.hostname);
  const sameInput = inputUrl && URL.parse(inputUrl)?.origin === url.origin;
  const localName = isBlockedNetworkHostname(hostname);
  const refused = (address?: string) =>
    new NetworkAddressError(
      `${targetLabel} refused ${url.origin} (blocked local network address${address ? ` ${address}` : ""}). Only public addresses or a private address matching the original input's scheme, host and port are allowed.`,
    );
  if (localName && !sameInput) throw refused();
  if (getNetworkAddressFamily(hostname) !== 0) {
    if (isBlockedNetworkAddress(hostname) && !(sameInput && isPrivateNetworkAddress(hostname))) {
      throw refused();
    }
    return { url, addresses: [] };
  }
  let addresses: NetworkLookupAddress[];
  try {
    addresses = await lookup(hostname);
  } catch (cause) {
    throw new NetworkAddressError(`${targetLabel} refused ${url.origin}. DNS lookup failed.`, {
      cause,
    });
  }
  if (!addresses.length)
    throw new NetworkAddressError(
      `${targetLabel} refused ${url.origin}. DNS returned no addresses.`,
    );
  if (localName) {
    const eligible = addresses.filter(
      ({ address }) => !isBlockedNetworkAddress(address) || isPrivateNetworkAddress(address),
    );
    if (!eligible.length) throw refused();
    return { url, addresses: eligible };
  }
  const blocked = addresses.find(({ address }) => isBlockedNetworkAddress(address));
  if (blocked) throw refused(blocked.address);
  return { url, addresses };
}

export async function assertNetworkTargetAllowed(
  rawUrl: string,
  options: Pick<NetworkGuardOptions, "targetLabel" | "lookup" | "inputUrl">,
): Promise<void> {
  await resolveNetworkTarget(rawUrl, options);
}

export function isInputUrlFetch(fetchImpl: typeof fetch): boolean {
  return inputOrigins.has(fetchImpl);
}

export function createInputUrlFetch(fetchImpl: typeof fetch, inputUrl: string): typeof fetch {
  const input = URL.parse(inputUrl);
  if (!input || (input.protocol !== "http:" && input.protocol !== "https:")) return fetchImpl;
  if (inputOrigins.get(fetchImpl) === input.origin) return fetchImpl;
  // A private literal needs no DNS and carries its origin through to linked requests.
  const customPage =
    !isNativeOrBoundGlobalFetch(fetchImpl) &&
    !supportsDnsPinnedFetch(fetchImpl) &&
    !isPrivateNetworkAddress(input.hostname);
  return buildGuardedFetch(fetchImpl, { inputUrl, targetLabel: "URL fetch target" }, customPage);
}

export function createNetworkGuardedFetch(
  fetchImpl: typeof fetch,
  options: NetworkGuardOptions,
): typeof fetch {
  return buildGuardedFetch(fetchImpl, options, false);
}

function buildGuardedFetch(
  fetchImpl: typeof fetch,
  {
    targetLabel,
    inputUrl,
    lookup = defaultLookup,
    maxRedirects = DEFAULT_MAX_REDIRECTS,
    pinnedFetchImpl,
  }: NetworkGuardOptions,
  customPage: boolean,
): typeof fetch {
  const guardedFetch = async (
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1],
    redirectCount = 0,
  ): Promise<Response> => {
    const rawUrl = getInputUrl(input);
    // A caller may supply a rendered page. Redirects and linked resources still use the guard.
    const target =
      customPage && redirectCount === 0 && rawUrl === inputUrl
        ? { url: new URL(rawUrl), addresses: [] }
        : await resolveNetworkTarget(rawUrl, { lookup, targetLabel, inputUrl });
    const redirectMode = getRedirectMode(input, init);
    const requiresPinnedDns = target.addresses.length > 0;
    const isNativeFetch =
      isNativeOrBoundGlobalFetch(fetchImpl) && !supportsDnsPinnedFetch(fetchImpl);
    if (requiresPinnedDns && !isNativeFetch && !supportsDnsPinnedFetch(fetchImpl)) {
      throw new NetworkAddressError(
        `${targetLabel} refused ${target.url.origin}. This transport requires native fetch for DNS pinning.`,
      );
    }
    const pinnedInit = requiresPinnedDns
      ? attachDnsPinnedAddresses(
          {
            ...init,
            dispatcher: createPinnedDispatcher(target.addresses),
          } as Parameters<typeof fetch>[1] & { dispatcher: unknown },
          target.addresses,
        )
      : init;
    const fetchForPinnedDns = requiresPinnedDns
      ? isNativeFetch
        ? (pinnedFetchImpl ?? (isBunRuntime() ? fetchWithDnsPinnedAddresses : loadUndici().fetch))
        : (resolveDnsPinnedFetch(fetchImpl) ?? fetchImpl)
      : fetchImpl;
    if (redirectMode !== "follow") {
      return await fetchForPinnedDns(input, pinnedInit);
    }
    const response = await fetchForPinnedDns(input, { ...pinnedInit, redirect: "manual" });
    if (response.url && new URL(response.url).origin !== target.url.origin) {
      try {
        await resolveNetworkTarget(response.url, { lookup, targetLabel, inputUrl });
      } catch (error) {
        await response.body?.cancel().catch(() => {});
        throw error;
      }
    }
    if (response.redirected) {
      await response.body?.cancel().catch(() => {});
      throw new NetworkAddressError(
        `${targetLabel} refused ${target.url.origin}. The fetch implementation must return redirects for validation.`,
      );
    }
    if (![301, 302, 303, 307, 308].includes(response.status)) {
      if (redirectCount && !response.url) {
        Object.defineProperty(response, "url", { configurable: true, value: target.url.href });
      }
      return response;
    }
    const location = response.headers.get("location");
    if (!location) return response;
    await response.body?.cancel().catch(() => {});
    if (redirectCount >= maxRedirects) {
      throw new Error(`${targetLabel} redirected too many times`);
    }
    const method = getMethod(input, init);
    if (method !== "GET" && method !== "HEAD") {
      throw new Error(`${targetLabel} redirected a non-GET request`);
    }
    const nextUrl = new URL(location, response.url || target.url.href).href;
    const request = typeof input !== "string" && !(input instanceof URL) ? input : null;
    const headers = new Headers(init?.headers ?? request?.headers);
    if (new URL(nextUrl).origin !== target.url.origin) {
      for (const name of ["authorization", "proxy-authorization", "cookie", "cookie2"]) {
        headers.delete(name);
      }
    }
    return await guardedFetch(
      request ? new Request(nextUrl, request) : nextUrl,
      { ...init, body: null, method, headers },
      redirectCount + 1,
    );
  };
  if (customPage) return guardedFetch;
  if (inputUrl) inputOrigins.set(guardedFetch, new URL(inputUrl).origin);
  return markFetchAsDnsPinned(guardedFetch as typeof fetch);
}
