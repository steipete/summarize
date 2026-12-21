import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildAttachmentContentHash,
  buildExtractCacheKey,
  buildPromptContentHash,
  buildPromptHash,
  buildSummaryCacheKey,
  extractTaggedBlock,
  buildSlidesCacheKey,
  buildTranscriptCacheKey,
} from "../src/cache.js";

describe("cache keys and tags", () => {
  it("preserves stored v2 keys and honors explicit format versions", () => {
    const input = {
      url: "https://example.com/video",
      options: {},
      contentHash: "content",
      promptHash: "prompt",
      model: "provider/model",
      lengthKey: "chars:140",
      languageKey: "en",
      namespace: null,
      settings: {
        ocr: false,
        outputDir: "slides",
        sceneThreshold: 0.3,
        autoTuneThreshold: true,
        maxSlides: 10,
        minDurationSeconds: 5,
      },
    };
    for (const [buildKey, expected] of [
      [buildExtractCacheKey, "ba850bc3f591e460b0ab81510a930ddb4d088883f794cd9f5eb8c117d15e2e78"],
      [buildSummaryCacheKey, "b767951a7731f0b662b6b8176c8ba6aee111cda2b8129093fc4e54d2d48dbe8d"],
      [buildSlidesCacheKey, "6115ad6c0b4ebd85e5baa7e73abbd8efcdb0bcc02a0ed0af51a91d90dcac2910"],
      [buildTranscriptCacheKey, "0185328836b6ab8343efc887160b8035b20ed2d824cd1ba2c2259ef76901bf23"],
    ] as const) {
      expect(buildKey(input)).toBe(expected);
      expect(buildKey({ ...input, formatVersion: 2 })).toBe(expected);
      expect(buildKey({ ...input, formatVersion: 101 })).not.toBe(expected);
    }
  });

  it("extracts tagged blocks", () => {
    const prompt = "<instructions>Do the thing.</instructions>\n<content>Body</content>";
    expect(extractTaggedBlock(prompt, "instructions")).toBe("Do the thing.");
    expect(extractTaggedBlock(prompt, "content")).toBe("Body");
    expect(extractTaggedBlock(prompt, "context")).toBeNull();
    expect(extractTaggedBlock("<context>Site</context>", "context")).toBe("Site");
    expect(extractTaggedBlock("no tags here", "instructions")).toBeNull();
  });

  it("changes prompt hashes when context changes", () => {
    const instructions = "Summarize it.";
    const contextA = "URL: https://a.com";
    const contextB = "URL: https://b.com";
    const prompt1 = `<instructions>${instructions}</instructions>\n<context>${contextA}</context>\n<content></content>`;
    const prompt2 = `<instructions>${instructions}</instructions>\n<context>${contextB}</context>\n<content></content>`;

    const hash1 = buildPromptHash(prompt1);
    const hash2 = buildPromptHash(prompt2);

    expect(hash1).not.toBe(hash2);
  });

  it("hashes instructions-only prompt consistently", () => {
    const promptWithEmptyContext =
      "<instructions>Summarize.</instructions>\n<context></context>\n<content>Body</content>";
    const promptWithNoContextTag =
      "<instructions>Summarize.</instructions>\n<content>Body</content>";

    expect(buildPromptHash(promptWithEmptyContext)).toBe(buildPromptHash(promptWithNoContextTag));
  });

  it("hashes empty tags as empty text", () => {
    for (const prompt of [
      "<instructions></instructions>",
      "<context></context>",
      "<instructions></instructions><context></context>",
      "<instructions>  </instructions>",
    ]) {
      expect(buildPromptHash(prompt)).toBe(createHash("sha256").update("").digest("hex"));
    }
  });

  it("keeps the legacy whole-prompt fallback when no cache tags exist", () => {
    const prompt = "legacy prompt without tags";

    expect(buildPromptHash(prompt)).toBe(createHash("sha256").update(prompt).digest("hex"));
  });

  it("changes summary keys when inputs change", () => {
    const input = {
      contentHash: "content",
      promptHash: "prompt",
      model: "openai/gpt-5.2",
      lengthKey: "chars:140",
      languageKey: "en",
    };
    const base = buildSummaryCacheKey(input);
    for (const override of [
      { model: "openai/gpt-4.1" },
      { lengthKey: "chars:200" },
      { languageKey: "de" },
    ]) {
      expect(buildSummaryCacheKey({ ...input, ...override })).not.toBe(base);
    }
  });

  it("changes extract keys when transcript timestamp options change", () => {
    const base = buildExtractCacheKey({
      url: "https://example.com/video",
      options: { youtubeTranscript: "auto", transcriptTimestamps: false },
    });
    const withTimestamps = buildExtractCacheKey({
      url: "https://example.com/video",
      options: { youtubeTranscript: "auto", transcriptTimestamps: true },
    });

    expect(withTimestamps).not.toBe(base);
  });

  it("hashes the prompt content block instead of a fallback body", () => {
    const base = buildPromptContentHash({
      prompt: "<instructions>Do it.</instructions><content>Body</content>",
      fallbackContent: "fallback",
    });
    const withSlides = buildPromptContentHash({
      prompt:
        "<instructions>Do it.</instructions><content>Body\n\nSlide timeline:\n[slide:1] hello</content>",
      fallbackContent: "fallback",
    });

    expect(base).not.toBeNull();
    expect(withSlides).not.toBeNull();
    expect(withSlides).not.toBe(base);
  });

  it("hashes attachment bytes as binary content identity", () => {
    const base = buildAttachmentContentHash({
      attachments: [{ kind: "image", mediaType: "image/png", bytes: new Uint8Array([1, 2, 3]) }],
    });
    const same = buildAttachmentContentHash({
      attachments: [{ kind: "image", mediaType: "IMAGE/PNG", bytes: new Uint8Array([1, 2, 3]) }],
    });
    const differentBytes = buildAttachmentContentHash({
      attachments: [{ kind: "image", mediaType: "image/png", bytes: new Uint8Array([1, 2, 4]) }],
    });
    const differentMediaType = buildAttachmentContentHash({
      attachments: [{ kind: "image", mediaType: "image/jpeg", bytes: new Uint8Array([1, 2, 3]) }],
    });

    expect(base).not.toBeNull();
    expect(same).toBe(base);
    expect(differentBytes).not.toBe(base);
    expect(differentMediaType).not.toBe(base);
    expect(buildAttachmentContentHash({ attachments: [] })).toBeNull();
  });
});
