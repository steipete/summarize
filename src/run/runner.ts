import { execFile } from "node:child_process";
import { handleDaemonRequest } from "../daemon/cli.js";
import { resolveCliLocaleFromArgs } from "../locale.js";
import type { ExecFileFn } from "../markitdown.js";
import { parseCliProgram, handleHelpRequest, handleRefreshFreeRequest } from "./cli-preflight.js";
import { executeCliSummarizeCommand } from "./cli-summarize-command.js";
import { createPerfTrace } from "./perf-trace.js";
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
  fetch: typeof fetch;
  execFile?: ExecFileFn;
  stdin?: NodeJS.ReadableStream;
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
};

export async function runCli(
  argv: string[],
  { env: inputEnv, fetch, execFile: execFileOverride, stdin, stdout, stderr }: RunEnv,
): Promise<void> {
  const perfTrace = createPerfTrace({ env: inputEnv, stderr });
  const runStdout = perfTrace?.wrapStdout(stdout) ?? stdout;

  try {
    const { normalizedArgv, preSeparatorArgv, envForRun } = prepareRunEnvironment(argv, inputEnv);
    perfTrace?.mark("cli:environment");
    const locale = resolveCliLocaleFromArgs(normalizedArgv, envForRun);
    envForRun.SUMMARIZE_LOCALE = locale;
    const preflightArgv = stripCliLocaleArgs(preSeparatorArgv, locale);
    const ctx = {
      normalizedArgv: preflightArgv,
      envForRun,
      fetchImpl: fetch,
      stdout: runStdout,
      stderr,
    };
    if (handleHelpRequest(ctx)) return;
    if (await handleRefreshFreeRequest(ctx)) return;
    if (await handleStatusCliRequest(ctx)) return;
    if (await handleDaemonRequest(ctx)) return;
    // Slides also accepts a source after the option separator.
    if (
      await handleSlidesCliRequest({ ...ctx, normalizedArgv: stripCliLocaleArgs(normalizedArgv) })
    )
      return;
    if (await handleTranscriberCliRequest(ctx)) return;
    perfTrace?.mark("cli:preflight");

    const program = parseCliProgram({ ...ctx, normalizedArgv });
    if (!program) return;
    perfTrace?.mark("cli:parsed");

    if (
      handleVersionFlag({
        versionRequested: Boolean(program.opts().version),
        stdout: runStdout,
        importMetaUrl: import.meta.url,
      })
    ) {
      return;
    }

    applyWidthOverride({ width: program.opts().width, env: envForRun });

    const promptOverride = await resolvePromptOverride({
      prompt: program.opts().prompt,
      promptFile: program.opts().promptFile,
    });

    if (await handleCacheUtilityFlags(ctx)) return;
    await executeCliSummarizeCommand({
      ...ctx,
      program,
      execFileImpl: execFileOverride ?? execFile,
      stdin,
      promptOverride,
      perfTrace,
    });
  } finally {
    perfTrace?.finish();
  }
}
