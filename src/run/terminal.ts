type TerminalStream = NodeJS.WritableStream &
  Partial<Pick<NodeJS.WriteStream, "isTTY" | "columns" | "rows">>;

export function isRichTty(stream: TerminalStream): boolean {
  return Boolean(stream.isTTY);
}

export function supportsColor(
  stream: TerminalStream,
  env: Record<string, string | undefined>,
): boolean {
  if (env.FORCE_COLOR) return env.FORCE_COLOR !== "0";
  if (env.NO_COLOR) return false;
  if (!isRichTty(stream)) return false;
  const term = env.TERM?.toLowerCase();
  return Boolean(term && term !== "dumb");
}

export function terminalWidth(
  stream: TerminalStream,
  env: Record<string, string | undefined> = {},
): number {
  return terminalDimension(stream.columns, env.COLUMNS, 80);
}

export function terminalHeight(
  stream: TerminalStream,
  env: Record<string, string | undefined> = {},
): number {
  return terminalDimension(stream.rows, env.LINES, 24);
}

function terminalDimension(value: unknown, envValue: string | undefined, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.floor(value);
  }
  const fromEnv = envValue ? Number(envValue) : NaN;
  if (Number.isFinite(fromEnv) && fromEnv > 0) {
    return Math.floor(fromEnv);
  }
  return fallback;
}

const DEFAULT_MAX_RENDER_WIDTH = 120;

export function markdownRenderWidth(
  stream: TerminalStream,
  env: Record<string, string | undefined>,
): number {
  // Leave one column for terminal auto-wrap before an explicit newline (#101).
  return Math.max(20, Math.min(terminalWidth(stream, env) - 1, DEFAULT_MAX_RENDER_WIDTH));
}

export function ansi(code: string, input: string, enabled: boolean): string {
  if (!enabled) return input;
  return `\u001b[${code}m${input}\u001b[0m`;
}
