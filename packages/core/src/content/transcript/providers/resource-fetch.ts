import { createNetworkGuardedFetch, type NetworkLookup } from "../../network-guard.js";

export function createTranscriptResourceFetch(fetchImpl: typeof fetch, lookup?: NetworkLookup) {
  return createNetworkGuardedFetch(fetchImpl, { targetLabel: "Transcript resource URL", lookup });
}
