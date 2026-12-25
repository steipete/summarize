import {
  assertNetworkTargetAllowed,
  createNetworkGuardedFetch,
  type NetworkLookup,
} from "@steipete/summarize-core/content";

const TARGET_LABEL = "URL fetch target";

export async function createDaemonInputFetch(fetchImpl: typeof fetch, inputUrl: string) {
  await assertDaemonUrlFetchAllowed(inputUrl, { inputUrl });
  return createDaemonUrlFetchGuard(fetchImpl, { inputUrl });
}

export async function assertDaemonUrlFetchAllowed(
  rawUrl: string,
  options?: { lookup?: NetworkLookup; inputUrl?: string },
): Promise<void> {
  await assertNetworkTargetAllowed(rawUrl, {
    targetLabel: TARGET_LABEL,
    lookup: options?.lookup,
    inputUrl: options?.inputUrl,
  });
}

export function createDaemonUrlFetchGuard(
  fetchImpl: typeof fetch,
  options: { lookup?: NetworkLookup; pinnedFetchImpl?: typeof fetch; inputUrl?: string } = {},
): typeof fetch {
  return createNetworkGuardedFetch(fetchImpl, {
    targetLabel: TARGET_LABEL,
    lookup: options.lookup,
    pinnedFetchImpl: options.pinnedFetchImpl,
    inputUrl: options.inputUrl,
  });
}
