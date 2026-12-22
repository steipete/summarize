import { CommanderError, type Command } from "commander";
import { readCliOptionValue } from "../cli-args.js";
import { CliError, resolveCliLocaleFromArgs } from "../locale.js";
import { refreshFree } from "../refresh-free.js";
import {
  applyHelpStyle,
  attachRichHelp,
  buildDaemonHelp,
  buildProgram,
  buildRefreshFreeHelp,
  buildSlidesProgram,
  buildStatusHelp,
  buildTranscriberHelp,
} from "./help.js";

type HelpContext = {
  normalizedArgv: string[];
  envForRun: Record<string, string | undefined>;
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
};

function configureCliProgram(
  { normalizedArgv, envForRun, stdout, stderr }: HelpContext,
  slides: boolean,
): Command {
  const locale = resolveCliLocaleFromArgs(normalizedArgv, envForRun);
  const program = slides ? buildSlidesProgram(locale) : buildProgram(locale);
  program.configureOutput({
    writeOut: (str) => {
      stdout.write(str);
    },
    writeErr: (str) => {
      stderr.write(str);
    },
  });
  if (slides) applyHelpStyle(program, envForRun, stdout);
  else attachRichHelp(program, envForRun, stdout);
  return program;
}

export function parseCliProgram(ctx: HelpContext, slides = false): Command | null {
  const program = configureCliProgram(ctx, slides);
  program.exitOverride();
  try {
    program.parse(slides ? ctx.normalizedArgv.slice(1) : ctx.normalizedArgv, { from: "user" });
    return program;
  } catch (error) {
    if (error instanceof CommanderError && error.code === "commander.helpDisplayed") return null;
    throw error;
  }
}

export function handleHelpRequest(ctx: HelpContext): boolean {
  const { normalizedArgv, envForRun, stdout } = ctx;
  if (normalizedArgv[0]?.toLowerCase() !== "help") return false;
  const locale = resolveCliLocaleFromArgs(normalizedArgv, envForRun);
  const topic = normalizedArgv[1]?.toLowerCase();
  switch (topic) {
    case "refresh-free":
      stdout.write(`${buildRefreshFreeHelp(locale)}\n`);
      break;
    case "daemon":
      stdout.write(`${buildDaemonHelp(locale)}\n`);
      break;
    case "status":
      stdout.write(`${buildStatusHelp(locale)}\n`);
      break;
    case "transcriber":
      stdout.write(`${buildTranscriberHelp(locale)}\n`);
      break;
    default:
      configureCliProgram(ctx, topic === "slides").outputHelp();
  }
  return true;
}

export async function handleRefreshFreeRequest({
  normalizedArgv,
  envForRun,
  fetchImpl,
  stdout,
  stderr,
}: HelpContext & { fetchImpl: typeof fetch }): Promise<boolean> {
  if (normalizedArgv[0]?.toLowerCase() !== "refresh-free") return false;

  const verbose = normalizedArgv.includes("--verbose") || normalizedArgv.includes("--debug");
  const setDefault = normalizedArgv.includes("--set-default");
  const help =
    normalizedArgv.includes("--help") ||
    normalizedArgv.includes("-h") ||
    normalizedArgv.includes("help");

  if (help) {
    stdout.write(`${buildRefreshFreeHelp(resolveCliLocaleFromArgs(normalizedArgv, envForRun))}\n`);
    return true;
  }

  const runs = Number(readCliOptionValue(normalizedArgv, "--runs") ?? 2);
  const smart = Number(readCliOptionValue(normalizedArgv, "--smart") ?? 3);
  const minParams = Number(
    readCliOptionValue(normalizedArgv, "--min-params")?.replace(/b$/i, "") ?? 27,
  );
  const maxAgeDays = Number(readCliOptionValue(normalizedArgv, "--max-age-days") ?? 180);
  if (!Number.isFinite(runs) || runs < 0) throw new CliError("error.invalidRuns");
  if (!Number.isFinite(smart) || smart < 0) throw new CliError("error.invalidSmart");
  if (!Number.isFinite(minParams) || minParams < 0) throw new CliError("error.invalidMinParams");
  if (!Number.isFinite(maxAgeDays) || maxAgeDays < 0) throw new CliError("error.invalidMaxAge");

  await refreshFree({
    env: envForRun,
    fetchImpl,
    stdout,
    stderr,
    verbose,
    options: {
      runs,
      smart,
      minParamB: minParams,
      maxAgeDays,
      setDefault,
      maxCandidates: 10,
      concurrency: 4,
      timeoutMs: 10_000,
    },
  });
  return true;
}
