import {
  CliError,
  emitCliMessage,
  type CliProgressCallback,
  createCliTranslator,
  resolveCliLocaleFromEnv,
} from "./locale.js";
import {
  benchmarkOpenRouterModels,
  refineBenchmarkCandidates,
  selectBenchmarkCandidates,
} from "./refresh-free/benchmark.js";
import {
  fetchOpenRouterCatalog,
  filterOpenRouterFreeModels,
  rankOpenRouterModelsForBenchmark,
} from "./refresh-free/catalog.js";
import { writeFreeModelConfig } from "./refresh-free/config.js";
import { RefreshFreeReporter } from "./refresh-free/presentation.js";

type GenerateFreeOptions = {
  runs: number;
  smart: number;
  maxCandidates: number;
  concurrency: number;
  timeoutMs: number;
  minParamB: number;
  maxAgeDays: number;
  setDefault: boolean;
};

export async function refreshFree({
  env,
  fetchImpl,
  stdout,
  stderr,
  verbose = false,
  options = {},
  onMessage,
}: {
  env: Record<string, string | undefined>;
  fetchImpl: typeof fetch;
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
  verbose?: boolean;
  options?: Partial<GenerateFreeOptions>;
  onMessage?: CliProgressCallback;
}): Promise<void> {
  const reporter = new RefreshFreeReporter({ stderr, env, verbose, onMessage });

  const openrouterKey =
    typeof env.OPENROUTER_API_KEY === "string" && env.OPENROUTER_API_KEY.trim().length > 0
      ? env.OPENROUTER_API_KEY.trim()
      : null;
  if (!openrouterKey) {
    throw new CliError("error.openrouterKey");
  }

  const resolved: GenerateFreeOptions = {
    runs: 2,
    smart: 3,
    maxCandidates: 10,
    concurrency: 4,
    timeoutMs: 10_000,
    minParamB: 27,
    maxAgeDays: 180,
    setDefault: false,
    ...options,
  };
  const extraRuns = Math.max(0, Math.floor(resolved.runs));
  const totalRuns = 1 + extraRuns;
  const smart = Math.max(0, Math.floor(resolved.smart));
  const maxCandidates = Math.max(1, Math.floor(resolved.maxCandidates));
  const concurrency = Math.max(1, Math.floor(resolved.concurrency));
  const timeoutMs = Math.max(1, Math.floor(resolved.timeoutMs));
  const minParamB = Math.max(0, Math.floor(resolved.minParamB));
  const maxAgeDays = Math.max(0, Math.floor(resolved.maxAgeDays));

  reporter.fetchingCatalog();
  const catalogModels = await fetchOpenRouterCatalog(fetchImpl);
  const { freeModelsAll, freeModelsAgeFiltered, freeModels, ageFilteredIds, smallFilteredIds } =
    filterOpenRouterFreeModels(catalogModels, {
      maxAgeDays,
      minParamB,
    });
  if (freeModels.length === 0) {
    if (maxAgeDays > 0) {
      throw new CliError("error.noRecentFreeModels", { MAX_AGE_DAYS: maxAgeDays });
    }
    throw new CliError("error.noFreeModels");
  }

  const ageFilteredCount = freeModelsAll.length - freeModelsAgeFiltered.length;
  reporter.filteredOldModels({
    count: ageFilteredCount,
    total: freeModelsAll.length,
    maxAgeDays,
    ids: ageFilteredIds,
  });

  const filteredCount = freeModelsAgeFiltered.length - freeModels.length;
  reporter.filteredSmallModels({
    count: filteredCount,
    total: freeModelsAgeFiltered.length,
    minParamB,
    ids: smallFilteredIds,
  });

  const smartSorted = rankOpenRouterModelsForBenchmark(freeModels);

  reporter.benchmarkStarting({
    modelCount: smartSorted.length,
    totalRuns,
    concurrency,
    timeoutMs,
  });

  const benchmark = await benchmarkOpenRouterModels({
    models: smartSorted,
    openrouterKey,
    concurrency,
    timeoutMs,
    fetchImpl,
    onProgress: (state) => reporter.benchmarkProgress(state),
    onSuccess: (result) => reporter.benchmarkSuccess(result),
    onFailure: (result) => reporter.benchmarkFailure(result),
    onCooldown: (remainingMs) => reporter.cooldown(remainingMs),
  });

  reporter.benchmarkFinished();

  const { working } = benchmark;
  if (working.length === 0) {
    throw new CliError("error.noWorkingFreeModels", { testedCount: benchmark.testedCount });
  }

  reporter.benchmarkResults({
    workingCount: working.length,
    testedCount: benchmark.testedCount,
    failureCounts: benchmark.failureCounts,
  });

  const selectionOptions = { smart, maxCandidates };
  const selectedIdsInitial = selectBenchmarkCandidates(working, selectionOptions);

  if (extraRuns > 0 && selectedIdsInitial.length > 0) {
    reporter.refining(selectedIdsInitial.length, extraRuns);
  }

  const refined = await refineBenchmarkCandidates({
    working,
    selectedIds: selectedIdsInitial,
    extraRuns,
    openrouterKey,
    timeoutMs,
    fetchImpl,
    onFailure: ({ modelId, error }) => reporter.refinementFailure(modelId, error),
  });
  const selectedIds = selectBenchmarkCandidates(refined, selectionOptions);

  const selected =
    selectedIds.length > 0
      ? selectedIds.map((id) => `openrouter/${id}`)
      : refined.slice(0, maxCandidates).map((r) => `openrouter/${r.openrouterModelId}`);
  reporter.selected(selected.length);

  const configPath = await writeFreeModelConfig({
    env,
    candidates: selected,
    setDefault: resolved.setDefault,
  });
  const locale = resolveCliLocaleFromEnv(env);
  stdout.write(`${createCliTranslator(locale)("refresh.wroteConfig", { path: configPath })}\n`);

  emitCliMessage(onMessage, locale, "refresh.wroteConfig", {
    path: configPath,
  });
  reporter.selectedModels(selectedIds, refined);
}
