import type { Command } from "commander";
import type { InputTarget } from "../content/asset.js";
import { resolveInputTarget } from "../content/asset.js";
import { resolveCliLocaleFromEnv } from "../locale.js";
import { buildConciseHelp } from "./help.js";

type InputResolution = {
  inputTarget: InputTarget;
  cliProviderArgRaw: string | null;
};

export function resolveRunInput({
  program,
  cliFlagPresent,
  cliProviderArgRaw,
  env,
  stdout,
}: {
  program: Command;
  cliFlagPresent: boolean;
  cliProviderArgRaw: string | null;
  env: Record<string, string | undefined>;
  stdout: NodeJS.WritableStream;
}): InputResolution {
  const rawInput = program.args[0];
  if (rawInput) return { inputTarget: resolveInputTarget(rawInput), cliProviderArgRaw };
  if (cliFlagPresent && cliProviderArgRaw) {
    // Commander can consume a positional input as the optional --cli provider.
    try {
      return { inputTarget: resolveInputTarget(cliProviderArgRaw), cliProviderArgRaw: null };
    } catch {
      // A provider without an input gets the same usage error as an empty command.
    }
  }
  const help = buildConciseHelp(resolveCliLocaleFromEnv(env));
  stdout.write(`${help}\n`);
  throw Object.assign(new Error(help), { exitCode: 1, silent: true });
}
