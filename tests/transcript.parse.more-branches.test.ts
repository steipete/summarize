import { describe, expect, it } from "vitest";
import {
  parseJsonTranscript,
  parseVttTranscript,
} from "../packages/core/src/content/transcript/parse.js";

describe("transcript parsing branches", () => {
  it("skips note/style blocks and ignores cues without valid starts", () => {
    const vtt = [
      "WEBVTT",
      "",
      "NOTE ignored",
      "00:00:00.000 --> 00:00:01.000",
      "",
      "STYLE",
      "::cue { color: red; }",
      "",
      "00:00:02.000 --> bad",
      " Hello ",
      "NOTE in cue",
      "world",
      "",
      "bad timestamp line",
      "ignored",
      "",
    ].join("\n");

    expect(parseVttTranscript(vtt)).toEqual({
      text: "Hello world",
      segments: [{ startMs: 2000, endMs: null, text: "Hello world" }],
    });
  });

  it("falls back to plain VTT text when there are no valid segments", () => {
    const vtt = [
      "WEBVTT",
      "",
      "1",
      "No timing here",
      "",
      "REGION",
      "ignored",
      "",
      "Second line",
    ].join("\n");

    expect(parseVttTranscript(vtt)).toEqual({
      text: "No timing here\nignored\nSecond line",
      segments: null,
    });
    expect(parseVttTranscript("WEBVTT\r\n\r\n")).toEqual({ text: null, segments: null });
  });

  it("parses json segments from startMs/endMs and trims text", () => {
    expect(
      parseJsonTranscript([
        { text: "  Hello   there  ", startMs: 1200, endMs: 2300 },
        { utf8: "world", startMs: "bad", endMs: 2400 },
        null,
      ]).segments,
    ).toEqual([{ startMs: 1200, endMs: 2300, text: "Hello there" }]);
  });

  it("supports object transcripts and segment fallback text extraction", () => {
    expect(parseJsonTranscript({ transcript: " Full transcript " }).text).toBe("Full transcript");
    expect(parseJsonTranscript({ text: " Plain text " }).text).toBe("Plain text");
    expect(
      parseJsonTranscript({
        segments: [{ text: " first " }, { utf8: "second" }, { text: "   " }],
      }).text,
    ).toBe("first");
  });

  it("returns null for unsupported payloads", () => {
    expect(parseJsonTranscript({ nope: true })).toEqual({ text: null, segments: null });
    expect(parseJsonTranscript([{ nope: true }, { text: "   " }]).text).toBeNull();
    expect(parseJsonTranscript({ segments: [{ nope: true }] }).text).toBeNull();
  });

  it("reads Podcasting 2.0 JSON transcripts (body, startTime, endTime, speaker)", () => {
    const payload = {
      version: "1.0.0",
      segments: [
        { speaker: "Alice", startTime: 0.5, endTime: 1.25, body: "Hello" },
        { speaker: "Bob", startTime: 1.25, endTime: 2, body: "world" },
      ],
    };

    const { text, segments } = parseJsonTranscript(payload);
    expect(segments).toEqual([
      { startMs: 500, endMs: 1250, text: "Hello", speaker: "Alice" },
      { startMs: 1250, endMs: 2000, text: "world", speaker: "Bob" },
    ]);
    expect(text).toBe("Hello\nworld");
  });

  it("keeps explicit transcript text and prefers legacy fields when formats overlap", () => {
    const row = {
      text: "Legacy",
      body: "Podcast",
      speaker: "  ",
      startMs: 0,
      start: 1,
      startTime: 2,
      end: 3,
      endTime: 4,
    };
    expect(parseJsonTranscript({ text: "Full text", segments: [row] })).toEqual({
      text: "Full text",
      segments: [{ startMs: 0, endMs: 3000, text: "Legacy" }],
    });
  });

  it("keeps untimed podcast text without inventing timestamps", () => {
    expect(parseJsonTranscript({ segments: [{ body: " Hello " }, { body: "world" }] })).toEqual({
      text: "Hello\nworld",
      segments: null,
    });
  });
});
