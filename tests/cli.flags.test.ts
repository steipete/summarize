import { describe, expect, it } from "vitest";
import {
  parseDiarizationMode,
  parseDurationMs,
  parseEmbeddedVideoMode,
  parseExtractFormat,
  parseFirecrawlMode,
  parseLengthArg,
  parseMarkdownMode,
  parseMaxExtractCharactersArg,
  parseMaxOutputTokensArg,
  parseMetricsMode,
  parsePreprocessMode,
  parseRetriesArg,
  parseStreamMode,
  parseVideoMode,
  parseYoutubeMode,
} from "../src/flags.js";
import { buildProgram } from "../src/run/help.js";
import { resolveRunnerFlags } from "../src/run/runner-flags.js";
import { normalizeMediaInputArgv, prepareRunEnvironment } from "../src/run/runner-setup.js";
import { resolveSlideSettings } from "../src/slides/index.js";

describe("cli flag parsing", () => {
  it("defaults summary length to long", () => {
    const program = buildProgram();
    program.parse(["https://example.com"], { from: "user" });

    expect(program.opts().length).toBe("long");
  });

  it("treats a URL after bare --diarize as the positional input", () => {
    const url = "https://www.youtube.com/watch?v=abcdefghijk";
    const argv = normalizeMediaInputArgv(["--diarize", url]);
    const program = buildProgram();
    program.parse(argv, { from: "user" });

    expect(argv).toEqual(["--diarize=auto", url]);
    expect(program.opts().diarize).toBe("auto");
    expect(program.args).toEqual([url]);
  });

  it.each(["recording.mp3", "/tmp/interview.mp4"])(
    "treats %s after bare --diarize as the positional input",
    (input) => {
      const argv = normalizeMediaInputArgv(["--diarize", input]);
      const program = buildProgram();
      program.parse(argv, { from: "user" });

      expect(argv).toEqual(["--diarize=auto", input]);
      expect(program.opts().diarize).toBe("auto");
      expect(program.args).toEqual([input]);
    },
  );

  it("keeps explicit diarization providers intact", () => {
    const url = "https://www.youtube.com/watch?v=abcdefghijk";
    expect(normalizeMediaInputArgv(["--diarize", "openai", url])).toEqual([
      "--diarize",
      "openai",
      url,
    ]);
  });

  it("keeps bare --diarize unchanged when no positional input follows", () => {
    expect(normalizeMediaInputArgv(["--diarize"])).toEqual(["--diarize"]);
  });

  it("treats a URL after bare --slides as the positional input", () => {
    const url = "https://www.youtube.com/watch?v=abcdefghijk";
    const { normalizedArgv: argv } = prepareRunEnvironment(["--slides", url], {});
    const program = buildProgram();
    program.parse(argv, { from: "user" });

    expect(argv).toEqual(["--slides=true", url]);
    expect(program.opts().slides).toBe("true");
    expect(program.args).toEqual([url]);
  });

  it.each(["lecture.mp4", "/tmp/talk.mkv"])(
    "treats %s after bare --slides as the positional input",
    (input) => {
      const argv = normalizeMediaInputArgv(["--slides", input]);
      const program = buildProgram();
      program.parse(argv, { from: "user" });

      expect(argv).toEqual(["--slides=true", input]);
      expect(program.opts().slides).toBe("true");
      expect(program.args).toEqual([input]);
    },
  );

  it("keeps explicit boolean values after --slides intact", () => {
    const url = "https://example.com";
    expect(normalizeMediaInputArgv(["--slides", "off", url])).toEqual(["--slides", "off", url]);
    const program = buildProgram();
    program.parse(["--slides", "off", url], { from: "user" });
    expect(program.opts().slides).toBe("off");
    expect(program.args).toEqual([url]);
  });

  it("keeps bare --slides unchanged when no positional input follows", () => {
    expect(normalizeMediaInputArgv(["--slides"])).toEqual(["--slides"]);
    expect(normalizeMediaInputArgv(["--slides", "--json"])).toEqual(["--slides", "--json"]);
  });

  it("keeps bare --slides before the -- separator unchanged", () => {
    expect(normalizeMediaInputArgv(["--slides", "--", "clip.mp4"])).toEqual([
      "--slides",
      "--",
      "clip.mp4",
    ]);
    expect(normalizeMediaInputArgv(["--", "--slides", "clip.mp4"])).toEqual([
      "--",
      "--slides",
      "clip.mp4",
    ]);
  });

  it("rejects unsupported --slides and --slides-ocr values", () => {
    expect(() => resolveSlideSettings({ slides: "bogus", cwd: "/" })).toThrow(
      /Unsupported --slides: bogus/,
    );
    expect(() => resolveSlideSettings({ slides: 1, cwd: "/" })).toThrow(/Unsupported --slides: 1/);
    expect(() => resolveSlideSettings({ slides: true, slidesOcr: "bogus", cwd: "/" })).toThrow(
      /Unsupported --slides-ocr: bogus/,
    );
  });

  it("accepts boolean words for --slides and rejects explicit empty values", () => {
    expect(resolveSlideSettings({ slides: "yes", cwd: "/" })?.enabled).toBe(true);
    expect(resolveSlideSettings({ slides: "off", cwd: "/" })).toBeNull();
    expect(() => resolveSlideSettings({ slides: "", cwd: "/" })).toThrow(/Unsupported --slides:/);
  });

  it("parses speaker identity profiles and repeatable timestamp anchors", () => {
    const program = buildProgram();
    program.parse(
      [
        "--diarize=elevenlabs",
        "--identify-speakers",
        "--speaker-profile",
        "modern-wisdom",
        "--speaker-at",
        "0:12=Chris Williamson",
        "--speaker-at",
        "1:42=Joe Santagato",
        "--remember-speakers",
        "https://www.youtube.com/watch?v=abcdefghijk",
      ],
      { from: "user" },
    );

    expect(program.opts()).toMatchObject({
      diarize: "elevenlabs",
      identifySpeakers: true,
      speakerProfile: "modern-wisdom",
      speakerAt: ["0:12=Chris Williamson", "1:42=Joe Santagato"],
      rememberSpeakers: true,
    });
  });

  it("parses --no-identify-speakers without enabling identification by default", () => {
    const defaultProgram = buildProgram();
    defaultProgram.parse(["https://www.youtube.com/watch?v=abcdefghijk"], { from: "user" });
    expect(defaultProgram.opts().identifySpeakers).toBeUndefined();

    const disabledProgram = buildProgram();
    disabledProgram.parse(
      ["--no-identify-speakers", "https://www.youtube.com/watch?v=abcdefghijk"],
      { from: "user" },
    );
    expect(disabledProgram.opts().identifySpeakers).toBe(false);
  });

  it.each([
    ["--diarize", parseDiarizationMode, ["auto", "elevenlabs", "openai"]],
    ["--youtube", parseYoutubeMode, ["auto", "web", "apify", "yt-dlp", "no-auto"]],
    ["--embedded-video", parseEmbeddedVideoMode, ["auto", "off", "prefer", "both"]],
    ["--video-mode", parseVideoMode, ["auto", "transcript", "understand"]],
    ["--firecrawl", parseFirecrawlMode, ["auto", "off", "always"]],
    ["--markdown-mode", parseMarkdownMode, ["auto", "off", "llm", "readability"]],
    ["--format", parseExtractFormat, ["markdown", "text"]],
    ["--preprocess", parsePreprocessMode, ["off", "auto", "always"]],
    ["--stream", parseStreamMode, ["auto", "on", "off"]],
    ["--metrics", parseMetricsMode, ["off", "on", "detailed"]],
  ] as const)("normalizes %s and reports the flag in errors", (flag, parse, values) => {
    for (const value of values) {
      expect(parse(value)).toBe(value);
      expect(parse(` ${value.toUpperCase()} `)).toBe(value);
    }
    for (const invalid of ["nope", "constructor", "__proto__"]) {
      expect(() => parse(invalid)).toThrow(`Unsupported ${flag}`);
    }
  });

  it("accepts the CLI aliases for extraction and preprocessing", () => {
    expect(parseYoutubeMode("autp")).toBe("auto");
    expect(parseExtractFormat("md")).toBe("markdown");
    expect(parseExtractFormat("txt")).toBe("text");
    expect(parseExtractFormat("plain")).toBe("text");
    expect(parsePreprocessMode("on")).toBe("always");
  });

  it("parses --timeout durations", () => {
    expect(parseDurationMs("30")).toBe(30_000);
    expect(parseDurationMs("30s")).toBe(30_000);
    expect(parseDurationMs("2m")).toBe(120_000);
    expect(parseDurationMs("500ms")).toBe(500);
    expect(() => parseDurationMs("0")).toThrow(/Unsupported --timeout/);
  });

  it("disables only the extraction limit with blank or zero counts", () => {
    for (const value of [" ", "0", "0.0k"]) {
      expect(parseMaxExtractCharactersArg(value)).toBeNull();
      expect(() => parseLengthArg(value)).toThrow(/Unsupported --length/);
      expect(() => parseMaxOutputTokensArg(value)).toThrow(/Unsupported --max-output-tokens/);
    }
    expect(parseMaxExtractCharactersArg("0.0109K")).toBe(10);
    expect(parseMaxOutputTokensArg(" 1.5M ")).toBe(1_500_000);
  });

  it("parses --length as preset or character count", () => {
    expect(parseLengthArg("medium")).toEqual({ kind: "preset", preset: "medium" });
    expect(parseLengthArg("20k")).toEqual({ kind: "chars", maxCharacters: 20_000 });
    expect(parseLengthArg("1500")).toEqual({ kind: "chars", maxCharacters: 1500 });
    expect(parseLengthArg("50")).toEqual({ kind: "chars", maxCharacters: 50 });
    expect(parseLengthArg("10")).toEqual({ kind: "chars", maxCharacters: 10 });
    expect(() => parseLengthArg("1")).toThrow(/Unsupported --length/);
    expect(() => parseLengthArg("9")).toThrow(/Unsupported --length/);
    expect(() => parseLengthArg("nope")).toThrow(/Unsupported --length/);
  });

  it("parses --max-output-tokens", () => {
    expect(parseMaxOutputTokensArg(undefined)).toBeNull();
    expect(parseMaxOutputTokensArg("2k")).toBe(2000);
    expect(parseMaxOutputTokensArg("1500")).toBe(1500);
    expect(parseMaxOutputTokensArg("16")).toBe(16);
    expect(() => parseMaxOutputTokensArg("1")).toThrow(/Unsupported --max-output-tokens/);
    expect(() => parseMaxOutputTokensArg("15")).toThrow(/Unsupported --max-output-tokens/);
    expect(() => parseMaxOutputTokensArg("nope")).toThrow(/Unsupported --max-output-tokens/);
  });

  it("parses --max-extract-characters", () => {
    expect(parseMaxExtractCharactersArg(undefined)).toBeNull();
    expect(parseMaxExtractCharactersArg("8k")).toBe(8000);
    expect(parseMaxExtractCharactersArg("15000")).toBe(15000);
    expect(() => parseMaxExtractCharactersArg("5")).toThrow(/max-extract-characters/);
    expect(() => parseMaxExtractCharactersArg("nope")).toThrow(/max-extract-characters/);
  });

  it("parses --retries", () => {
    expect(parseRetriesArg("0")).toBe(0);
    expect(parseRetriesArg("3")).toBe(3);
    expect(() => parseRetriesArg("1e0")).toThrow(/Unsupported --retries/);
    expect(() => parseRetriesArg("0x2")).toThrow(/Unsupported --retries/);
    expect(() => parseRetriesArg("2.0")).toThrow(/Unsupported --retries/);
    expect(() => parseRetriesArg("-1")).toThrow(/Unsupported --retries/);
  });

  it("does not apply YouTube defaults to lookalike hostnames", () => {
    const url = "https://notyoutube.com/watch?v=abcdefghijk";
    const normalizedArgv = ["--extract", url];
    const program = buildProgram();
    program.parse(normalizedArgv, { from: "user" });

    const flags = resolveRunnerFlags({
      normalizedArgv,
      programOpts: program.opts() as Record<string, unknown>,
      envForRun: {},
      url,
    });

    expect(flags.isYoutubeUrl).toBe(false);
    expect(flags.format).toBe("markdown");
  });

  it("accepts dash-prefixed inputs after the end-of-options separator", () => {
    const { normalizedArgv, preSeparatorArgv } = prepareRunEnvironment(
      ["--extract", "--", "--format=.pdf"],
      {},
    );
    const program = buildProgram();
    program.parse(normalizedArgv, { from: "user" });

    expect(program.args).toEqual(["--format=.pdf"]);
    expect(
      resolveRunnerFlags({
        normalizedArgv: preSeparatorArgv,
        programOpts: program.opts() as Record<string, unknown>,
        envForRun: {},
        url: null,
      }).format,
    ).toBe("markdown");
  });
});
