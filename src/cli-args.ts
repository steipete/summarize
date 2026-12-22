import type { Command } from "commander";
import { CliError } from "./locale.js";

export function hasFlag(argv: readonly string[], ...names: string[]): boolean {
  return argv.some((arg) => names.some((name) => arg === name || arg.startsWith(`${name}=`)));
}

// No CLI option currently documents an empty string as a clearing operation.
const allowEmpty: ReadonlySet<string> = new Set();

// Commander treats negative numbers and a lone dash as operands, even before --.
const negativeNumber = /^-(?:\d+|\d*\.\d+)(?:e[+-]?\d+)?$/i;

export function validateCliValues(program: Command, argv: readonly string[]) {
  let positional = false;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (!arg.trim()) throw new CliError("error.blankArgument");
    if (arg === "--") positional = true;
    if (positional || !arg.startsWith("-")) continue;

    // Commander accepts both --long=value and attached short values (-odir).
    const short = !arg.startsWith("--");
    const flag = short ? arg.slice(0, 2) : arg.split("=", 1)[0];
    const option = program.options.find((item) => item.short === flag || item.long === flag);
    if (!option && negativeNumber.test(arg)) throw new CliError("error.blankArgument");
    if (!option?.required && !option?.optional) continue;
    const inline = flag !== arg;
    const value = inline ? arg.slice(flag.length).replace(/^=/, "") : argv[index + 1];
    const dashValue = value?.startsWith("-") && (!inline || short);
    if (
      option.optional &&
      !inline &&
      (value === undefined || (dashValue && value !== "-" && !negativeNumber.test(value)))
    )
      continue;
    const name = option.long ?? flag;
    if (value === undefined || dashValue || (!value.trim() && !allowEmpty.has(name))) {
      if (name === "--locale" && !value?.startsWith("-"))
        throw new CliError("error.localeRequired");
      throw new CliError("error.optionValue", { flag, option: name });
    }
    if (!inline) index++;
  }
}
