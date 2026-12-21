import type { ExtractedLinkContent } from "@steipete/summarize-core/content";
import type { FinishLabel } from "./finish-line-types.js";

export type ExtractDiagnosticsForFinishLine = {
  strategy: "bird" | "xurl" | "twitter-syndication" | "nitter" | "firecrawl" | "html";
  firecrawl: { used: boolean };
  markdown: {
    used: boolean;
    provider: ExtractedLinkContent["diagnostics"]["markdown"]["provider"];
    notes?: string | null;
  };
  transcript: { textProvided: boolean; provider: string | null };
};

function tweetSource(strategy: string) {
  return strategy === "xurl" ||
    strategy === "bird" ||
    strategy === "twitter-syndication" ||
    strategy === "nitter"
    ? strategy
    : null;
}

export function buildExtractFinishLabel(args: {
  extracted: { diagnostics: ExtractDiagnosticsForFinishLine };
  format: "text" | "markdown";
  markdownMode: "off" | "auto" | "llm" | "readability";
  hasMarkdownLlmCall: boolean;
}): FinishLabel {
  const finish = (via: string | null = null): FinishLabel => ({
    kind: "extract",
    format: args.format,
    via,
  });

  const transcriptProvided = Boolean(args.extracted.diagnostics.transcript?.textProvided);
  if (transcriptProvided) {
    const provider = args.extracted.diagnostics.transcript?.provider;
    return finish(provider ? `transcript/${provider}` : "transcript");
  }

  const { strategy, firecrawl, markdown } = args.extracted.diagnostics;
  if (strategy === "firecrawl" || firecrawl?.used) return finish("firecrawl");
  if (args.format === "markdown") {
    if (strategy === "html" && args.markdownMode === "readability") {
      return finish("readability");
    }

    if (markdown?.used) {
      if (markdown.provider === "firecrawl") return finish("firecrawl");
      if (
        args.markdownMode === "readability" ||
        markdown.notes
          ?.toLowerCase()
          .includes(/* i18n-ignore: Core extraction diagnostic marker. */ "readability html used")
      )
        return finish("readability");
      if (args.hasMarkdownLlmCall) return finish("llm");
      return finish(markdown.notes === "markitdown+ocr" ? "markitdown+ocr" : "markitdown");
    }
  }
  return finish(tweetSource(strategy));
}

export function buildSummaryFinishLabel(args: {
  extracted: { diagnostics: ExtractDiagnosticsForFinishLine; wordCount: number };
}): FinishLabel | null {
  const { strategy } = args.extracted.diagnostics;
  const source = tweetSource(strategy);
  const sources: string[] = source ? [source] : [];
  if (strategy === "firecrawl" || args.extracted.diagnostics.firecrawl?.used) {
    sources.push("firecrawl");
  }
  const transcriptProvided = Boolean(args.extracted.diagnostics.transcript?.textProvided);
  const words =
    typeof args.extracted.wordCount === "number" && Number.isFinite(args.extracted.wordCount)
      ? args.extracted.wordCount
      : 0;
  if (sources.length === 0 && (transcriptProvided || words <= 0)) return null;
  return { kind: "summary", words: transcriptProvided ? 0 : words, sources };
}
