import { Command } from "commander";
import { normalizeCliValues } from "../cli-args.js";
import { CliError, resolveCliLocaleFromArgs, type CliLocale } from "../locale.js";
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
import { argvBeforeSeparator, stripCliLocaleArgs } from "./runner-setup.js";

type HelpContext = {
  normalizedArgv: string[];
  envForRun: Record<string, string | undefined>;
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
};

function parsePort(raw: string) {
  const port = Number(raw);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new CliError("error.daemonPort");
  return port;
}

const daemonOptions = () => new Command().option("--port <port>", "", parsePort);

const cliPrograms = {
  "": buildProgram,
  slides: buildSlidesProgram,
  status: () =>
    new Command().option("--json").option("--probe").option("--verbose").option("--no-color"),
  "refresh-free": () =>
    new Command()
      .option("--runs <count>")
      .option("--smart <count>")
      .option("--min-params <count>")
      .option("--max-age-days <days>")
      .option("--set-default")
      .option("--verbose")
      .option("--debug")
      .option("--no-color"),
  "transcriber setup": () =>
    new Command().option("--model <name>").option("--theme <name>").option("--no-color"),
  "daemon install": () =>
    daemonOptions().requiredOption("--token <token>").option("--dev").option("--extension-id <id>"),
  "daemon run": () => daemonOptions().option("--token <token>"),
  "daemon status": () => new Command(),
  "daemon restart": () => new Command(),
  "daemon uninstall": () => new Command(),
  "daemon native-host": () =>
    new Command()
      .option("--extension-id <id>")
      .option("--parent-window <handle>")
      .argument("<origin>"),
} satisfies Record<string, (locale: CliLocale) => Command>;

type CommandPath = keyof typeof cliPrograms;
export const commandPaths = Object.keys(cliPrograms) as CommandPath[];

export function buildCliProgram(path: CommandPath, locale: CliLocale = "en") {
  const program = cliPrograms[path](locale);
  if (path) program.name(path).option("--locale <locale>");
  return program;
}

function showHelp(ctx: HelpContext, topic?: string, sub?: string) {
  const { normalizedArgv, envForRun, stdout } = ctx;
  const locale = resolveCliLocaleFromArgs(normalizedArgv, envForRun);
  const helpEnv = { ...envForRun, SUMMARIZE_LOCALE: locale };
  switch (topic) {
    case "refresh-free":
      stdout.write(`${buildRefreshFreeHelp(locale)}\n`);
      break;
    case "daemon":
      stdout.write(`${buildDaemonHelp(locale, sub)}\n`);
      break;
    case "status":
      stdout.write(`${buildStatusHelp(locale)}\n`);
      break;
    case "transcriber":
      stdout.write(`${buildTranscriberHelp(locale)}\n`);
      break;
    default: {
      const program = topic === "slides" ? buildSlidesProgram(locale) : buildProgram(locale);
      program.configureOutput({
        writeOut: (str) => {
          stdout.write(str);
        },
      });
      if (topic === "slides") applyHelpStyle(program, helpEnv, stdout);
      else attachRichHelp(program, helpEnv, stdout);
      program.outputHelp();
    }
  }
}

export function parseCliProgram(ctx: HelpContext): Command | null {
  const { normalizedArgv, stdout, stderr } = ctx;
  const argv = stripCliLocaleArgs(normalizedArgv);
  const before = argvBeforeSeparator(argv);
  const words = before.filter((arg) => arg !== "--help" && arg !== "-h");
  const helpFlag = words.length !== before.length;
  const helpCommand = words[0]?.toLowerCase() === "help";
  if (helpCommand) words.shift();
  const topic = words[0]?.toLowerCase();
  const sub = words[1]?.toLowerCase();
  const path =
    commandPaths.find(
      (name) =>
        name && name.split(" ").every((part, index) => part === words[index]?.toLowerCase()),
    ) ?? "";
  const nested = topic === "daemon" || topic === "transcriber";
  const commandSize = path.split(" ").length;
  const topicHelp =
    (nested && sub === "help") || (path && path !== "slides" && words[commandSize] === "help");
  if (helpFlag || helpCommand || topicHelp) {
    showHelp(ctx, topic, path ? sub : undefined);
    return null;
  }

  const program = buildCliProgram(path);
  program
    .helpOption(false)
    .exitOverride()
    .configureOutput({
      writeOut: (str) => {
        stdout.write(str);
      },
      writeErr: (str) => {
        stderr.write(str);
      },
    });
  program.on("option:version", () => {
    for (const argument of program.registeredArguments) argument.argOptional();
  });
  // Validate the original order so stripping --locale cannot hide a missing value.
  const parsed = normalizeCliValues(program, normalizedArgv);
  if (nested && !path) {
    if (sub && topic === "transcriber")
      throw new CliError("error.transcriberCommand", { subcommand: sub });
    showHelp(ctx, topic);
    throw Object.assign(new Error(topic), { exitCode: 1, silent: true });
  }
  program.parse(path ? stripCliLocaleArgs(parsed).slice(commandSize) : parsed, { from: "user" });
  return program;
}

export async function handleRefreshFreeRequest({
  program,
  envForRun,
  fetchImpl,
  stdout,
  stderr,
}: HelpContext & { program: Command; fetchImpl: typeof fetch }): Promise<boolean> {
  if (program.name() !== "refresh-free") return false;
  const opts = program.opts();
  const verbose = Boolean(opts.verbose || opts.debug);
  const setDefault = Boolean(opts.setDefault);
  const runs = Number(opts.runs ?? 2);
  const smart = Number(opts.smart ?? 3);
  const minParams = Number(opts.minParams?.trim().replace(/b$/i, "") ?? 27);
  const maxAgeDays = Number(opts.maxAgeDays ?? 180);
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
