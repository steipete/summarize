import { describe, expect, it } from "vitest";
import {
  buildLengthPartsForFinishLine,
  type ExtractedForLengths,
} from "../src/run/finish-line-lengths.js";
import { buildFinishLineText } from "../src/run/finish-line.js";

const extracted = (url: string): ExtractedForLengths => ({
  url,
  siteName: "Example",
  totalCharacters: 1_000,
  wordCount: 160,
  transcriptCharacters: 960,
  transcriptLines: 10,
  transcriptWordCount: 160,
  transcriptSource: "generic",
  transcriptionProvider: null,
  mediaDurationSeconds: 60,
  video: null,
  isVideoOnly: false,
  diagnostics: { transcript: { cacheStatus: "miss" } },
});

describe("finish line transcript lengths", () => {
  it("uses the same estimates in both views and includes the input below 95 percent", () => {
    const row = {
      ...extracted("https://example.test/file"),
      transcriptCharacters: 948,
      transcriptWordCount: null,
      mediaDurationSeconds: null,
      transcriptSource: "whisper",
      transcriptionProvider: " local ",
    };
    const parts = buildLengthPartsForFinishLine(row, true);
    const seconds = (158 / 160) * 60;
    expect(parts).toEqual([
      {
        kind: "compactTranscript",
        media: "podcast",
        words: 158,
        durationSeconds: seconds,
        approximate: true,
      },
      { kind: "length", key: "finish.inputLength", values: { words: 160, chars: 1000 } },
      {
        kind: "length",
        key: "finish.transcriptLength",
        values: { words: 158, chars: 948, durationSeconds: seconds, approximate: true },
      },
      "tx=whisper/local cache=miss",
    ]);
    expect(buildLengthPartsForFinishLine(row, false)).toEqual(parts?.slice(0, 1));
    expect(buildLengthPartsForFinishLine({ ...row, transcriptCharacters: 950 }, true)).toHaveLength(
      3,
    );
  });

  it("does not label lookalike hostnames as YouTube", () => {
    const text = buildFinishLineText({
      elapsedMs: 1000,
      model: null,
      costUsd: null,
      detailed: false,
      report: { llm: [], services: { firecrawl: { requests: 0 }, apify: { requests: 0 } } },
      extraParts: buildLengthPartsForFinishLine(
        extracted("https://notyoutube.com/watch?v=abcdefghijk"),
        false,
      ),
    });
    expect(text.line).toContain("1m podcast · 160 words");
    expect(text.line).not.toContain("YouTube");
  });
});
