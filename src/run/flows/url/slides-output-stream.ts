import { createSlidesPresentationStream } from "@steipete/summarize-core/slides";
import type { SummaryStreamHandler } from "../../../engine/events.js";
import { createTerminalMarkdownStreamer } from "../../markdown-streamer.js";
import { createStreamOutputGate, type StreamOutputMode } from "../../stream-output.js";
import { isRichTty } from "../../terminal.js";

export function createSlidesSummaryStreamHandler({
  stdout,
  env,
  envForRun,
  plain,
  outputMode,
  clearProgressForStdout,
  restoreProgressAfterStdout,
  renderSlide,
  getSlideIndexOrder,
  getSlideMeta,
  debugWrite,
}: {
  stdout: NodeJS.WritableStream;
  env: Record<string, string | undefined>;
  envForRun: Record<string, string | undefined>;
  plain: boolean;
  outputMode: StreamOutputMode;
  clearProgressForStdout: () => void;
  restoreProgressAfterStdout?: (() => void) | null;
  renderSlide: (index: number, title?: string | null) => Promise<void>;
  getSlideIndexOrder: () => number[];
  getSlideMeta?: ((index: number) => { total: number; timestamp: number | null }) | null;
  debugWrite?: ((text: string) => void) | null;
}): SummaryStreamHandler {
  const shouldRenderMarkdown = !plain && isRichTty(stdout);
  const outputGate = !shouldRenderMarkdown
    ? createStreamOutputGate({
        stdout,
        clearProgressForStdout,
        restoreProgressAfterStdout: restoreProgressAfterStdout ?? null,
        outputMode,
        richTty: isRichTty(stdout),
      })
    : null;
  const markdown = shouldRenderMarkdown
    ? createTerminalMarkdownStreamer({
        stdout,
        env,
        envForRun,
        clearProgressForStdout,
        restoreProgressAfterStdout,
      })
    : null;
  let visible = "";
  let emittedInChunk = false;
  const pushVisible = (segment: string) => {
    if (!segment) return;
    const prevVisible = visible;
    visible += segment;
    if (outputGate) {
      emittedInChunk = outputGate.handleChunk(visible, prevVisible) || emittedInChunk;
      return;
    }
    emittedInChunk = markdown?.push(segment) || emittedInChunk;
  };

  const pushVisibleLines = (segment: string) => {
    if (!segment) return;
    const parts = segment.split("\n");
    for (let i = 0; i < parts.length; i += 1) {
      const line = (parts[i] ?? "").replace(/^#{1,6}\s+/, "");
      const suffix = i < parts.length - 1 ? "\n" : "";
      if (!line && !suffix) continue;
      pushVisible(`${line}${suffix}`);
    }
  };

  const createStream = () =>
    createSlidesPresentationStream({
      getSlideIndexOrder,
      getSlideMeta,
      debugWrite,
      onSlide: async (index, title) => {
        await renderSlide(index, title);
        emittedInChunk = true;
      },
      onText: (segment, kind) => {
        if (kind === "slide-body") {
          pushVisibleLines(segment);
          return;
        }
        pushVisible(segment);
      },
    });
  let stream = createStream();

  return {
    acceptsRawDeltas: true,
    onChunk: async ({ appended }) => {
      emittedInChunk = false;
      await stream.push(appended);
      return emittedInChunk;
    },
    onDone: async () => {
      emittedInChunk = false;
      await stream.finish();
      const emitted = outputGate ? outputGate.finalize(visible) : markdown?.finish(visible);
      return emitted || emittedInChunk;
    },
    onReset: () => {
      outputGate?.reset();
      markdown?.reset();
      visible = "";
      emittedInChunk = false;
      stream = createStream();
    },
  };
}
