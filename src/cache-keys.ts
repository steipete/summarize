import { createHash } from "node:crypto";
import { CACHE_FORMAT_VERSION } from "@steipete/summarize-core/runtime";
import type { LengthArg } from "./flags.js";
import type { OutputLanguage } from "./language.js";

export function hashContent(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

export function hashJson(value: unknown): string {
  return hashContent(JSON.stringify(value));
}

export function normalizeContentForHash(content: string): string {
  return content.replaceAll("\r\n", "\n").trim();
}

export function extractTaggedBlock(
  prompt: string,
  tag: "instructions" | "content" | "context",
): string | null {
  const open = `<${tag}>`;
  const close = `</${tag}>`;
  const start = prompt.indexOf(open);
  if (start === -1) return null;
  const end = prompt.indexOf(close, start + open.length);
  if (end === -1) return null;
  return prompt.slice(start + open.length, end).trim();
}

export function buildPromptHash(prompt: string): string {
  const instructionsContent = extractTaggedBlock(prompt, "instructions");
  const contextContent = extractTaggedBlock(prompt, "context");

  // Empty tags count as present. Only untagged prompts use the whole prompt.
  if (instructionsContent === null && contextContent === null) return hashContent(prompt.trim());
  return hashContent(`${instructionsContent ?? ""}\n${contextContent ?? ""}`.trim());
}

export function buildPromptContentHash({
  prompt,
  fallbackContent,
}: {
  prompt: string;
  fallbackContent?: string | null;
}): string | null {
  const content = extractTaggedBlock(prompt, "content") ?? fallbackContent ?? null;
  if (!content || content.trim().length === 0) return null;
  return hashContent(normalizeContentForHash(content));
}

export function buildAttachmentContentHash({
  attachments,
}: {
  attachments: Array<{ kind: string; mediaType: string; bytes: Uint8Array }>;
}): string | null {
  if (attachments.length === 0) return null;
  return hashJson({
    attachments: attachments.map((attachment) => ({
      kind: attachment.kind,
      mediaType: attachment.mediaType.toLowerCase(),
      byteLength: attachment.bytes.byteLength,
      byteHash: hashContent(attachment.bytes),
    })),
  });
}

export function buildLengthKey(lengthArg: LengthArg): string {
  return lengthArg.kind === "preset"
    ? `preset:${lengthArg.preset}`
    : `chars:${lengthArg.maxCharacters}`;
}

export function buildLanguageKey(outputLanguage: OutputLanguage): string {
  return outputLanguage.kind === "auto" ? "auto" : outputLanguage.tag;
}

// Field selection and order are part of the persisted key format.
export function buildExtractCacheKey({
  url,
  options,
  formatVersion = CACHE_FORMAT_VERSION,
}: {
  url: string;
  options: Record<string, unknown>;
  formatVersion?: number;
}): string {
  return hashJson({ url, options, formatVersion });
}

export function buildSummaryCacheKey({
  contentHash,
  promptHash,
  model,
  lengthKey,
  languageKey,
  formatVersion = CACHE_FORMAT_VERSION,
}: {
  contentHash: string;
  promptHash: string;
  model: string;
  lengthKey: string;
  languageKey: string;
  formatVersion?: number;
}): string {
  return hashJson({
    contentHash,
    promptHash,
    model,
    lengthKey,
    languageKey,
    formatVersion,
  });
}

export function buildSlidesCacheKey({
  url,
  settings,
  formatVersion = CACHE_FORMAT_VERSION,
}: {
  url: string;
  settings: {
    ocr: boolean;
    outputDir: string;
    sceneThreshold: number;
    autoTuneThreshold: boolean;
    maxSlides: number;
    minDurationSeconds: number;
  };
  formatVersion?: number;
}): string {
  return hashJson({
    url,
    settings: {
      ocr: settings.ocr,
      outputDir: settings.outputDir,
      sceneThreshold: settings.sceneThreshold,
      autoTuneThreshold: settings.autoTuneThreshold,
      maxSlides: settings.maxSlides,
      minDurationSeconds: settings.minDurationSeconds,
    },
    formatVersion,
  });
}

export function buildTranscriptCacheKey({
  url,
  namespace,
  formatVersion,
  fileMtime,
}: {
  url: string;
  namespace: string | null;
  formatVersion?: number;
  fileMtime?: number | null;
}): string {
  return hashJson({
    url,
    namespace,
    fileMtime: fileMtime ?? null,
    formatVersion: formatVersion ?? CACHE_FORMAT_VERSION,
  });
}
