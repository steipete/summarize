import { createMarkdownStreamer, render as renderMarkdownAnsi } from "markdansi";
import { prepareMarkdownForTerminalStreaming } from "./markdown.js";
import { markdownRenderWidth, supportsColor } from "./terminal.js";

export function createTerminalMarkdownStreamer({
  stdout,
  env,
  envForRun,
  clearProgressForStdout,
  restoreProgressAfterStdout,
}: {
  stdout: NodeJS.WritableStream;
  env: Record<string, string | undefined>;
  envForRun: Record<string, string | undefined>;
  clearProgressForStdout: () => void;
  restoreProgressAfterStdout?: (() => void) | null;
}) {
  const create = () =>
    createMarkdownStreamer({
      render: (markdown) =>
        renderMarkdownAnsi(prepareMarkdownForTerminalStreaming(markdown), {
          width: markdownRenderWidth(stdout, env),
          wrap: true,
          color: supportsColor(stdout, envForRun),
          hyperlinks: true,
        }),
      spacing: "single",
    });
  let streamer = create();
  let wroteText = false;
  function write(text: string) {
    if (!text) return false;
    clearProgressForStdout();
    stdout.write(wroteText ? text : `\n${text.replace(/^\n+/, "")}`);
    wroteText = true;
    restoreProgressAfterStdout?.();
    return true;
  }
  return {
    push: (appended: string) => write(streamer.push(appended)),
    finish: (fallback?: string) => {
      if (write(streamer.finish())) return true;
      if (wroteText || !fallback) return false;
      clearProgressForStdout();
      stdout.write(`\n${fallback.trim()}\n`);
      restoreProgressAfterStdout?.();
      return true;
    },
    reset: () => {
      streamer = create();
      wroteText = false;
    },
  };
}
