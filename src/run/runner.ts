import { execFile } from "node:child_process";
import { loadSummarizeConfig, mergeConfigEnv } from "../config.js";
import { handleDaemonRequest } from "../daemon/cli.js";
import { resolveCliLocaleFromArgs } from "../locale.js";
import type { ExecFileFn } from "../markitdown.js";
import { parseCliProgram, handleRefreshFreeRequest } from "./cli-preflight.js";
import { executeCliSummarizeCommand } from "./cli-summarize-command.js";
import { createPerfTrace } from "./perf-trace.js";
import { resolveRunInput } from "./run-input.js";
import {
  applyWidthOverride,
  handleCacheUtilityFlags,
  handleVersionFlag,
  prepareRunEnvironment,
  resolvePromptOverride,
  stripCliLocaleArgs,
} from "./runner-setup.js";
import { handleSlidesCliRequest } from "./slides-cli.js";
import { handleStatusCliRequest } from "./status-cli.js";
import { handleTranscriberCliRequest } from "./transcriber-cli.js";

type RunEnv = {
  env: Record<string, string | undefined>;
  loadEnv?: () => Promise<Record<string, string | undefined>>;
  fetch: typeof fetch;
  execFile?: ExecFileFn;
  stdin?: NodeJS.ReadableStream;
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
};

export async function runCli(
  argv: string[],
  { env: inputEnv, loadEnv, fetch, execFile: execFileOverride, stdin, stdout, stderr }: RunEnv,
): Promise<void> {
  const perfTrace = createPerfTrace({ env: inputEnv, stderr });
  const runStdout = perfTrace?.wrapStdout(stdout) ?? stdout;

  try {
    const {
      normalizedArgv,
      preSeparatorArgv,
      envForRun: initial,
    } = prepareRunEnvironment(argv, inputEnv);
    const program = parseCliProgram({
      normalizedArgv,
      envForRun: initial,
      stdout: runStdout,
      stderr,
    });
    if (!program) return;
    perfTrace?.mark("cli:parsed");
    const opts = program.opts();
    if (
      handleVersionFlag({
        versionRequested: Boolean(opts.version),
        stdout: runStdout,
        importMetaUrl: import.meta.url,
      })
    )
      return;

    const input =
      program.name() === "summarize" && !opts.clearCache && !opts.cacheStats
        ? resolveRunInput({ program, argv: preSeparatorArgv, env: initial, stdout: runStdout })
        : null;
    const env = loadEnv ? { ...(await loadEnv()), ...initial } : initial;
    const { config } = loadSummarizeConfig({ env });
    const envForRun = mergeConfigEnv({ env, config });
    envForRun.SUMMARIZE_LOCALE = resolveCliLocaleFromArgs(normalizedArgv, envForRun);
    perfTrace?.mark("cli:environment");
    const ctx = {
      program,
      normalizedArgv: stripCliLocaleArgs(preSeparatorArgv),
      envForRun,
      fetchImpl: fetch,
      stdout: runStdout,
      stderr,
    };
    if (await handleRefreshFreeRequest(ctx)) return;
    if (await handleStatusCliRequest(ctx)) return;
    if (await handleDaemonRequest(ctx)) return;
    if (await handleSlidesCliRequest(ctx)) return;
    if (await handleTranscriberCliRequest(ctx)) return;
    if (!input) {
      await handleCacheUtilityFlags({ ...ctx, normalizedArgv: stripCliLocaleArgs(normalizedArgv) });
      return;
    }
    perfTrace?.mark("cli:preflight");

    applyWidthOverride({ width: opts.width, env: envForRun });

    const promptOverride = await resolvePromptOverride({
      prompt: opts.prompt,
      promptFile: opts.promptFile,
    });

    await executeCliSummarizeCommand({
      ...ctx,
      input,
      execFileImpl: execFileOverride ?? execFile,
      stdin,
      promptOverride,
      perfTrace,
    });
  } finally {
    perfTrace?.finish();
  }
}
