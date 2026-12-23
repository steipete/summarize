import {
  createNetworkGuardedFetch,
  isInputUrlFetch,
  type NetworkLookup,
} from "../../network-guard.js";

export function createTranscriptResourceFetch(fetchImpl: typeof fetch, lookup?: NetworkLookup) {
  if (isInputUrlFetch(fetchImpl)) return fetchImpl;
  return createNetworkGuardedFetch(fetchImpl, { targetLabel: "Transcript resource URL", lookup });
}
