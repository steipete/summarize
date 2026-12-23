import { parseCliProgram } from "../../src/run/cli-preflight.js";
import { discardStream } from "./streams.js";

export function parseTestProgram(...normalizedArgv: string[]) {
  const program = parseCliProgram({
    normalizedArgv,
    envForRun: {},
    stdout: discardStream(),
    stderr: discardStream(),
  });
  if (!program) throw new Error("Expected a command, got help");
  return program;
}
