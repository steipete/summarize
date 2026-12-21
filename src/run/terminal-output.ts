import { render as renderMarkdownAnsi } from "markdansi";
import { prepareMarkdownForTerminal } from "./markdown.js";
import { isRichTty, markdownRenderWidth, supportsColor } from "./terminal.js";

export function writeTerminalText(
  {
    stdout,
    env,
    envForRun,
  }: {
    stdout: NodeJS.WritableStream;
    env: Record<string, string | undefined>;
    envForRun: Record<string, string | undefined>;
  },
  text: string,
  mode: "summary" | "markdown" | "text",
  plain: boolean,
) {
  const tty = isRichTty(stdout);
  const rich = mode !== "text" && !plain && tty;
  const rendered = rich
    ? renderMarkdownAnsi(prepareMarkdownForTerminal(text), {
        width: markdownRenderWidth(stdout, env),
        wrap: true,
        color: supportsColor(stdout, envForRun),
        hyperlinks: true,
      })
    : text;
  if (rich) {
    stdout.write(`\n${rendered.replace(/^\n+/, "")}`);
  } else if (mode === "summary") {
    if (tty) stdout.write("\n");
    stdout.write(rendered.replace(/^\n+/, ""));
  } else {
    // Plain extraction keeps the source's leading whitespace.
    stdout.write(rendered);
  }
  if (!rendered.endsWith("\n")) stdout.write("\n");
}
