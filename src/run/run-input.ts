import type { Command } from "commander";
import type { InputTarget } from "../content/asset.js";
import { resolveInputTarget } from "../content/asset.js";
import { parseCliProviderName } from "../llm/provider-registry.js";
import { resolveCliLocaleFromArgs } from "../locale.js";
import { buildConciseHelp } from "./help.js";

export type InputResolution = {
  inputTarget: InputTarget;
  cliProviderArgRaw: string | null;
};

export function resolveRunInput({
  program,
  argv,
  env,
  stdout,
}: {
  program: Command;
  argv: readonly string[];
  env: Record<string, string | undefined>;
  stdout: NodeJS.WritableStream;
}): InputResolution {
  const cli = program.opts().cli;
  const cliProviderArgRaw = typeof cli === "string" ? cli : null;
  const rawInput = program.args[0];
  if (rawInput) return { inputTarget: resolveInputTarget(rawInput), cliProviderArgRaw };
  // Only a bare --cli can consume the next positional input. --cli=value is always explicit.
  const cliFlag = argv.findLast((arg) => arg === "--cli" || arg.startsWith("--cli="));
  if (cliFlag === "--cli" && cliProviderArgRaw && !parseCliProviderName(cliProviderArgRaw)) {
    try {
      return { inputTarget: resolveInputTarget(cliProviderArgRaw), cliProviderArgRaw: null };
    } catch {
      // A provider without an input gets the same usage error as an empty command.
    }
  }
  const help = buildConciseHelp(resolveCliLocaleFromArgs(argv, env));
  stdout.write(`${help}\n`);
  throw Object.assign(new Error(help), { exitCode: 1, silent: true });
}
