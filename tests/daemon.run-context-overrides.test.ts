import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { CacheState, CacheStore } from "../src/cache.js";
import { createTestSummarizeUrlFlowContext } from "./helpers/application-summarize.js";

function makeTempHome(): string {
  return mkdtempSync(join(tmpdir(), "summarize-daemon-home-"));
}

function writeConfig(home: string, config: Record<string, unknown>) {
  const configDir = join(home, ".summarize");
  mkdirSync(configDir, { recursive: true });
  writeFileSync(join(configDir, "config.json"), JSON.stringify(config), "utf8");
}

describe("daemon/flow-context (overrides)", () => {
  const makeCacheState = (): CacheState => ({
    mode: "bypass",
    store: null,
    ttlMs: 0,
    maxBytes: 0,
    path: null,
  });

  it("defaults to long + auto language when unset", () => {
    const home = makeTempHome();
    const ctx = createTestSummarizeUrlFlowContext({
      env: { HOME: home },
      fetchImpl: fetch,
      cache: makeCacheState(),
      modelOverride: null,
      promptOverride: null,
      lengthRaw: "",
      languageRaw: "",
      maxExtractCharacters: null,
      runStartedAtMs: Date.now(),
      stdoutSink: { writeChunk: () => {} },
    });

    expect(ctx.flags.lengthArg).toEqual({ kind: "preset", preset: "long" });
    expect(ctx.flags.outputLanguage).toEqual({ kind: "auto" });
  });

  it("accepts custom length and language overrides", () => {
    const home = makeTempHome();
    writeConfig(home, { output: { language: "de" } });
    const ctx = createTestSummarizeUrlFlowContext({
      env: { HOME: home },
      fetchImpl: fetch,
      cache: makeCacheState(),
      modelOverride: null,
      promptOverride: null,
      lengthRaw: "20k",
      languageRaw: "German",
      maxExtractCharacters: null,
      runStartedAtMs: Date.now(),
      stdoutSink: { writeChunk: () => {} },
    });

    expect(ctx.flags.lengthArg).toEqual({ kind: "chars", maxCharacters: 20000 });
    expect(ctx.flags.outputLanguage.kind).toBe("fixed");
    expect(ctx.flags.outputLanguage.kind === "fixed" ? ctx.flags.outputLanguage.tag : null).toBe(
      "de",
    );
  });

  it("uses config language when request is unset, then prefers request overrides", () => {
    const home = makeTempHome();
    writeConfig(home, { output: { language: "de" } });
    const configCtx = createTestSummarizeUrlFlowContext({
      env: { HOME: home },
      fetchImpl: fetch,
      cache: makeCacheState(),
      modelOverride: null,
      promptOverride: null,
      lengthRaw: "xl",
      languageRaw: "",
      maxExtractCharacters: null,
      runStartedAtMs: Date.now(),
      stdoutSink: { writeChunk: () => {} },
    });
    expect(configCtx.flags.outputLanguage.kind).toBe("fixed");
    expect(
      configCtx.flags.outputLanguage.kind === "fixed" ? configCtx.flags.outputLanguage.tag : null,
    ).toBe("de");

    const requestCtx = createTestSummarizeUrlFlowContext({
      env: { HOME: home },
      fetchImpl: fetch,
      cache: makeCacheState(),
      modelOverride: null,
      promptOverride: null,
      lengthRaw: "xl",
      languageRaw: "English",
      maxExtractCharacters: null,
      runStartedAtMs: Date.now(),
      stdoutSink: { writeChunk: () => {} },
    });
    expect(requestCtx.flags.outputLanguage.kind).toBe("fixed");
    expect(
      requestCtx.flags.outputLanguage.kind === "fixed" ? requestCtx.flags.outputLanguage.tag : null,
    ).toBe("en");
  });

  it("uses config length when request length is unset, then prefers request overrides", () => {
    const home = makeTempHome();
    writeConfig(home, { output: { length: "short" } });

    const configCtx = createTestSummarizeUrlFlowContext({
      env: { HOME: home },
      fetchImpl: fetch,
      cache: makeCacheState(),
      modelOverride: null,
      promptOverride: null,
      lengthRaw: "",
      languageRaw: "auto",
      maxExtractCharacters: null,
      runStartedAtMs: Date.now(),
      stdoutSink: { writeChunk: () => {} },
    });
    expect(configCtx.flags.lengthArg).toEqual({ kind: "preset", preset: "short" });

    const requestCtx = createTestSummarizeUrlFlowContext({
      env: { HOME: home },
      fetchImpl: fetch,
      cache: makeCacheState(),
      modelOverride: null,
      promptOverride: null,
      lengthRaw: "20k",
      languageRaw: "auto",
      maxExtractCharacters: null,
      runStartedAtMs: Date.now(),
      stdoutSink: { writeChunk: () => {} },
    });
    expect(requestCtx.flags.lengthArg).toEqual({ kind: "chars", maxCharacters: 20000 });
  });

  it("keeps config output defaults in prompt instructions when promptOverride is set", () => {
    const home = makeTempHome();
    writeConfig(home, {
      output: { length: "short", language: "de" },
    });

    const ctx = createTestSummarizeUrlFlowContext({
      env: { HOME: home },
      fetchImpl: fetch,
      cache: makeCacheState(),
      modelOverride: null,
      promptOverride: "Explain for a kid.",
      lengthRaw: "",
      languageRaw: "",
      maxExtractCharacters: null,
      runStartedAtMs: Date.now(),
      stdoutSink: { writeChunk: () => {} },
    });

    expect(ctx.flags.lengthInstruction).toContain("Target length: around 900 characters");
    expect(ctx.flags.languageInstruction).toBe("Output should be German.");
  });

  it("applies run overrides for daemon contexts", () => {
    const home = makeTempHome();
    const ctx = createTestSummarizeUrlFlowContext({
      env: { HOME: home },
      fetchImpl: fetch,
      cache: makeCacheState(),
      modelOverride: null,
      promptOverride: null,
      lengthRaw: "xl",
      languageRaw: "auto",
      maxExtractCharacters: null,
      overrides: {
        firecrawlMode: "auto",
        markdownMode: "llm",
        preprocessMode: "always",
        youtubeMode: "no-auto",
        videoMode: "transcript",
        embeddedVideoMode: "both",
        transcriptTimestamps: null,
        transcriptDiarization: null,
        forceSummary: null,
        timeoutMs: 45_000,
        retries: 2,
        maxOutputTokensArg: 512,
        transcriber: null,
        autoCliFallbackEnabled: null,
        autoCliOrder: null,
      },
      runStartedAtMs: Date.now(),
      stdoutSink: { writeChunk: () => {} },
    });

    expect(ctx.flags.firecrawlMode).toBe("auto");
    expect(ctx.flags.markdownMode).toBe("llm");
    expect(ctx.flags.preprocessMode).toBe("always");
    expect(ctx.flags.youtubeMode).toBe("no-auto");
    expect(ctx.flags.videoMode).toBe("transcript");
    expect(ctx.flags.embeddedVideoMode).toBe("both");
    expect(ctx.flags.timeoutMs).toBe(45_000);
    expect(ctx.flags.retries).toBe(2);
    expect(ctx.flags.maxOutputTokensArg).toBe(512);
  });

  it("scopes the shared transcript cache by diarization mode", async () => {
    const home = makeTempHome();
    const get = vi.fn(async () => ({
      content: "Speaker 1: cached",
      source: "yt-dlp",
      expired: false,
      metadata: { diarizationProvider: "elevenlabs", speakerLabels: true },
    }));
    const set = vi.fn(async () => {});
    const store: CacheStore = {
      getText: () => null,
      getJson: () => null,
      setText: () => {},
      setJson: () => {},
      clear: () => {},
      close: () => {},
      transcriptCache: { get, set },
    };
    const cache: CacheState = {
      mode: "default",
      store,
      ttlMs: 0,
      maxBytes: 0,
      path: null,
    };
    const ctx = createTestSummarizeUrlFlowContext({
      env: { HOME: home },
      fetchImpl: fetch,
      cache,
      modelOverride: null,
      promptOverride: null,
      lengthRaw: "xl",
      languageRaw: "auto",
      maxExtractCharacters: null,
      overrides: {
        firecrawlMode: null,
        markdownMode: null,
        preprocessMode: null,
        youtubeMode: null,
        videoMode: null,
        embeddedVideoMode: null,
        transcriptTimestamps: null,
        transcriptDiarization: "elevenlabs",
        forceSummary: null,
        timeoutMs: null,
        retries: null,
        maxOutputTokensArg: null,
        transcriber: null,
        autoCliFallbackEnabled: null,
        autoCliOrder: null,
      },
      runStartedAtMs: Date.now(),
      stdoutSink: { writeChunk: () => {} },
    });

    await ctx.cache.store?.transcriptCache.get({ url: "https://example.com/video" });
    expect(get).toHaveBeenCalledWith({
      url: "summarize-diarize:elevenlabs:https://example.com/video",
    });
  });

  it("leaves cache wiring unchanged when no shared cache store exists", () => {
    const home = makeTempHome();
    const ctx = createTestSummarizeUrlFlowContext({
      env: { HOME: home },
      fetchImpl: fetch,
      cache: {
        mode: "default",
        store: null,
        ttlMs: 0,
        maxBytes: 0,
        path: null,
      },
      modelOverride: null,
      promptOverride: null,
      lengthRaw: "xl",
      languageRaw: "auto",
      maxExtractCharacters: null,
      overrides: {
        firecrawlMode: null,
        markdownMode: null,
        preprocessMode: null,
        youtubeMode: null,
        videoMode: null,
        embeddedVideoMode: null,
        transcriptTimestamps: null,
        transcriptDiarization: "elevenlabs",
        forceSummary: null,
        timeoutMs: null,
        retries: null,
        maxOutputTokensArg: null,
        transcriber: null,
        autoCliFallbackEnabled: null,
        autoCliOrder: null,
      },
      runStartedAtMs: Date.now(),
      stdoutSink: { writeChunk: () => {} },
    });

    expect(ctx.cache.store).toBeNull();
  });

  it("defaults markdownMode to readability when format=markdown", () => {
    const home = makeTempHome();
    const ctx = createTestSummarizeUrlFlowContext({
      env: { HOME: home },
      fetchImpl: fetch,
      cache: makeCacheState(),
      modelOverride: null,
      promptOverride: null,
      lengthRaw: "xl",
      languageRaw: "auto",
      maxExtractCharacters: null,
      format: "markdown",
      runStartedAtMs: Date.now(),
      stdoutSink: { writeChunk: () => {} },
    });

    expect(ctx.flags.markdownMode).toBe("readability");
  });

  it("adjusts desired output tokens based on length", () => {
    const home = makeTempHome();
    const shortCtx = createTestSummarizeUrlFlowContext({
      env: { HOME: home },
      fetchImpl: fetch,
      cache: makeCacheState(),
      modelOverride: null,
      promptOverride: null,
      lengthRaw: "short",
      languageRaw: "auto",
      maxExtractCharacters: null,
      runStartedAtMs: Date.now(),
      stdoutSink: { writeChunk: () => {} },
    });
    const xlCtx = createTestSummarizeUrlFlowContext({
      env: { HOME: home },
      fetchImpl: fetch,
      cache: makeCacheState(),
      modelOverride: null,
      promptOverride: null,
      lengthRaw: "xl",
      languageRaw: "auto",
      maxExtractCharacters: null,
      runStartedAtMs: Date.now(),
      stdoutSink: { writeChunk: () => {} },
    });

    const shortTokens = shortCtx.model.desiredOutputTokens;
    const xlTokens = xlCtx.model.desiredOutputTokens;
    if (typeof shortTokens !== "number" || typeof xlTokens !== "number") {
      throw new Error("expected desiredOutputTokens to be a number");
    }
    expect(shortTokens).toBeLessThan(xlTokens);
  });
});
