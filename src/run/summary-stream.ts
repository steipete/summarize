import type { SummaryStreamHandler } from "../engine/events.js";
import { createTerminalMarkdownStreamer } from "./markdown-streamer.js";
import { createStreamOutputGate, type StreamOutputMode } from "./stream-output.js";
import { isRichTty } from "./terminal.js";

export function createTerminalSummaryStream({
  stdout,
  env,
  envForRun,
  plain,
  outputMode,
  clearProgressForStdout,
  restoreProgressAfterStdout,
}: {
  stdout: NodeJS.WritableStream;
  env: Record<string, string | undefined>;
  envForRun: Record<string, string | undefined>;
  plain: boolean;
  outputMode?: StreamOutputMode | null;
  clearProgressForStdout: () => void;
  restoreProgressAfterStdout?: (() => void) | null;
}): SummaryStreamHandler {
  const richTty = isRichTty(stdout);
  if (!plain && richTty) {
    const markdown = createTerminalMarkdownStreamer({
      stdout,
      env,
      envForRun,
      clearProgressForStdout,
      restoreProgressAfterStdout,
    });
    return {
      acceptsRawDeltas: true,
      onChunk: ({ appended }) => markdown.push(appended),
      onDone: () => markdown.finish(),
      onReset: markdown.reset,
    };
  }
  const mode = outputMode ?? (richTty ? "delta" : "line");
  const delta = mode === "delta";
  const output = createStreamOutputGate({
    stdout,
    clearProgressForStdout,
    restoreProgressAfterStdout: delta ? null : restoreProgressAfterStdout,
    outputMode: mode,
    richTty: richTty && !delta,
    rewriteOnReplacement: richTty && delta,
    restoreDuringStream: !delta,
  });
  return {
    acceptsRawDeltas: true,
    onChunk: ({ streamed, prevStreamed }) => output.handleChunk(streamed, prevStreamed),
    onDone: (finalText) => {
      const emitted = output.finalize(finalText);
      if (delta) restoreProgressAfterStdout?.();
      return emitted;
    },
    onReset: output.reset,
  };
}
