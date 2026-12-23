import type { Command } from "commander";
import { CliError } from "./locale.js";

export function hasFlag(argv: readonly string[], ...names: string[]): boolean {
  return argv.some((arg) => names.some((name) => arg === name || arg.startsWith(`${name}=`)));
}

// No CLI option currently documents an empty string as a clearing operation.
const allowEmpty: ReadonlySet<string> = new Set();

function findOption(program: Command, flag: string) {
  return program.options.find((option) => option.short === flag || option.long === flag);
}

export function separateCliValue(token: string | undefined, program?: Command) {
  if (token === undefined || token === "--" || /^--[A-Za-z][A-Za-z0-9-]*(=.*)?$/.test(token))
    return undefined;
  const [name] = token.split("=", 1);
  if (name === "-h" || name === "--help" || (program && findOption(program, name)))
    return undefined;
  return token;
}

export function normalizeCliValues(program: Command, argv: readonly string[]): string[] {
  const args: string[] = [];
  let positional = false;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (!arg.trim()) throw new CliError("error.blankArgument");
    if (arg === "--") positional = true;
    const flag = arg.startsWith("--") ? arg.split("=", 1)[0] : arg.slice(0, 2);
    const option = positional ? undefined : findOption(program, flag);
    if (!option?.required && !option?.optional) {
      args.push(arg);
      continue;
    }

    const inline = flag !== arg;
    const value = inline
      ? arg.slice(flag.length).replace(/^=/, "")
      : separateCliValue(argv[index + 1], program);
    if (value === undefined && option.optional) {
      args.push(flag);
      continue;
    }
    const name = option.long ?? flag;
    if (value === undefined || (!value.trim() && !allowEmpty.has(name))) {
      if (name === "--locale") throw new CliError("error.localeRequired");
      throw new CliError("error.optionValue", { flag, option: name });
    }
    if (inline) {
      args.push(arg);
      continue;
    }
    // Commander otherwise treats dash-leading text after optional flags as another option.
    args.push(option.long ? `${option.long}=${value}` : `${flag}${value}`);
    index++;
  }
  return args;
}
