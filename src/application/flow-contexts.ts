import type { CacheState } from "../cache.js";
import type { MediaCache } from "../content/index.js";
import { summarizeAsset as summarizeAssetFlow } from "../run/flows/asset/summary.js";
import type { AssetSummaryContext, SummarizeAssetArgs } from "../run/flows/asset/types.js";
import type {
  UrlFlowContext,
  UrlFlowEventHooks,
  UrlFlowRuntimeHooks,
} from "../run/flows/url/types.js";
import type { PerfTrace } from "../run/perf-trace.js";

export function createRunFlowContexts(options: {
  cacheState: CacheState;
  mediaCache: MediaCache | null;
  io: UrlFlowContext["io"];
  flags: UrlFlowContext["flags"];
  model: UrlFlowContext["model"];
  runtimeHooks: Omit<UrlFlowRuntimeHooks, "summarizeAsset">;
  eventHooks?: UrlFlowEventHooks;
  assetFormat?: AssetSummaryContext["format"];
  perfTrace?: PerfTrace | null;
}) {
  const {
    cacheState,
    mediaCache,
    io,
    flags,
    model,
    runtimeHooks,
    eventHooks,
    assetFormat,
    perfTrace = null,
  } = options;

  const assetSummaryContext: AssetSummaryContext = {
    ...io,
    ...flags,
    ...model,
    ...runtimeHooks,
    format: assetFormat ?? flags.format,
    trackedFetch: io.fetch,
    onSummaryCached: eventHooks?.onSummaryCached ?? null,
    cache: cacheState,
    mediaCache,
  };

  const summarizeAsset = (args: SummarizeAssetArgs) =>
    summarizeAssetFlow(assetSummaryContext, args);

  return {
    assetSummaryContext,
    urlFlowContext: {
      io,
      flags,
      model,
      cache: cacheState,
      mediaCache,
      perfTrace,
      hooks: {
        onModelChosen: null,
        onExtracted: null,
        onSlidesExtracted: null,
        onSlidesProgress: null,
        onSlidesDone: null,
        onSlideChunk: undefined,
        onLinkPreviewProgress: null,
        onSummaryCached: null,
        ...eventHooks,
        ...runtimeHooks,
        summarizeAsset,
      },
    } satisfies UrlFlowContext,
  };
}
