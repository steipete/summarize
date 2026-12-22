import { describe, expect, it } from "vitest";
import { createCliSummarizeResolution } from "../src/run/cli-summarize-request.js";
import { buildProgram } from "../src/run/help.js";
import { resolveRunnerFlags } from "../src/run/runner-flags.js";

function resolveInput(input: Parameters<typeof createCliSummarizeResolution>[0]["input"]) {
  const normalizedArgv = [
    "--length",
    "medium",
    "--language",
    "French",
    "--timestamps",
    "--video-mode",
    "transcript",
    "--embedded-video",
    "prefer",
    "--fast",
    "--thinking",
    "high",
    "--markdown-mode",
    "llm",
    "--format",
    "md",
    "--diarize=elevenlabs",
    "--max-output-tokens",
    "512",
    "--transcriber",
    "parakeet",
    "--max-extract-characters",
    "8000",
    "--timeout",
    "4s",
    "--cli",
  ];
  const programOpts = buildProgram().parse(normalizedArgv, { from: "user" }).opts();
  const flags = resolveRunnerFlags({
    programOpts,
    normalizedArgv,
    envForRun: {},
    url: input.kind === "url" ? input.url : null,
  });
  return createCliSummarizeResolution({
    input,
    programOpts,
    flags,
    cliFlagPresent: true,
    cliProvider: null,
    modelOverride: "auto",
    promptOverride: null,
  });
}

describe("CLI summarize request", () => {
  it("keeps file and stdin inputs independent of URL extraction limits", () => {
    expect(resolveInput({ kind: "file", filePath: "/tmp/input.pdf" }).request.input).toEqual({
      kind: "file",
      filePath: "/tmp/input.pdf",
    });
    expect(resolveInput({ kind: "stdin" }).request.input).toEqual({ kind: "stdin" });
  });

  it("translates CLI flags into request and config inputs", () => {
    const resolution = resolveInput({ kind: "url", url: "https://example.com/" });
    expect(resolution.request).toMatchObject({
      input: { kind: "input-url", url: "https://example.com/", title: null, maxCharacters: 8_000 },
      modelOverride: "auto",
      format: "markdown",
      lengthRaw: "medium",
      languageRaw: "French",
      overrides: {
        firecrawlMode: "auto",
        markdownMode: "llm",
        transcriptTimestamps: true,
        transcriptDiarization: "elevenlabs",
        maxOutputTokensArg: 512,
        transcriber: "parakeet",
      },
    });
    expect(resolution.configInput).toMatchObject({
      languageRaw: "French",
      languageExplicit: true,
      videoModeRaw: "transcript",
      videoModeExplicit: true,
      embeddedVideoModeRaw: "prefer",
      embeddedVideoModeExplicit: true,
      cliFlagPresent: true,
      fast: true,
      thinkingRaw: "high",
    });
  });
});
