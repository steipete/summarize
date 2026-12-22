import type { Attachment } from "../../../llm/attachments.js";
import { resolveOpenAiClientConfig } from "../../../llm/providers/openai.js";
import { CliError } from "../../../locale.js";
import { buildFileSummaryPrompt, buildFileTextSummaryPrompt } from "../../../prompts/index.js";
import { formatBytes } from "../../../tty/format.js";
import {
  type AssetAttachment,
  MAX_DOCUMENT_BYTES_DEFAULT,
  shouldMarkitdownConvertMediaType,
  supportsNativeFileAttachment,
} from "../../attachments.js";
import { convertAssetToMarkdown, readAssetText } from "./content.js";
import type { AssetSummaryContext } from "./types.js";

type AssetPreprocessResult = {
  promptText: string;
  attachments: Attachment[];
  assetFooterParts: string[];
  textContent: { content: string; bytes: number } | null;
};

function canAttachDocument(
  { preprocessMode, fixedModelSpec, envForRun }: AssetSummaryContext,
  attachment: AssetAttachment,
): boolean {
  if (preprocessMode === "always") return false;
  if (fixedModelSpec?.transport !== "native") return false;
  if (
    !supportsNativeFileAttachment({
      provider: fixedModelSpec.provider,
      attachment,
    })
  ) {
    return false;
  }
  if (fixedModelSpec.provider !== "openai") return true;
  const resolvedOpenAiBaseUrl =
    fixedModelSpec.openaiBaseUrlOverride ?? (envForRun.OPENAI_BASE_URL?.trim() || null);
  try {
    const openaiConfig = resolveOpenAiClientConfig({
      apiKeys: {
        openaiApiKey: envForRun.OPENAI_API_KEY?.trim() || null,
        openrouterApiKey: envForRun.OPENROUTER_API_KEY?.trim() || null,
      },
      forceOpenRouter: fixedModelSpec.forceOpenRouter,
      openaiBaseUrlOverride: resolvedOpenAiBaseUrl,
      forceChatCompletions: fixedModelSpec.forceChatCompletions,
    });
    if (openaiConfig.isOpenRouter) return false;
    const host = new URL(openaiConfig.baseURL ?? "https://api.openai.com/v1").host.toLowerCase();
    return host === "api.openai.com";
  } catch {
    if (!resolvedOpenAiBaseUrl) return true;
    try {
      return new URL(resolvedOpenAiBaseUrl).host.toLowerCase() === "api.openai.com";
    } catch {
      return false;
    }
  }
}

function shouldAttachFile(ctx: AssetSummaryContext, attachment: AssetAttachment) {
  if (!attachment.bytes) throw new CliError("error.binaryMissingBytes");
  if (canAttachDocument(ctx, attachment)) {
    if (attachment.bytes.byteLength <= MAX_DOCUMENT_BYTES_DEFAULT) return true;
    if (ctx.preprocessMode === "off") {
      throw new CliError("error.pdfTooLarge", {
        value: formatBytes(attachment.bytes.byteLength),
        value2: formatBytes(MAX_DOCUMENT_BYTES_DEFAULT),
      });
    }
  } else if (ctx.preprocessMode === "off") {
    throw new CliError("error.attachBinary", { mediaType: attachment.mediaType });
  }
  return false;
}

export async function prepareAssetPrompt({
  ctx,
  attachment,
}: {
  ctx: AssetSummaryContext;
  attachment: AssetAttachment;
}): Promise<AssetPreprocessResult> {
  const textContent = readAssetText(attachment);
  const promptOptions = {
    filename: attachment.filename,
    summaryLength:
      ctx.lengthArg.kind === "preset"
        ? ctx.lengthArg.preset
        : { maxCharacters: ctx.lengthArg.maxCharacters },
    outputLanguage: ctx.outputLanguage,
    promptOverride: ctx.promptOverride ?? null,
    lengthInstruction: ctx.lengthInstruction ?? null,
    languageInstruction: ctx.languageInstruction ?? null,
  };
  if (attachment.kind === "image" || (!textContent && shouldAttachFile(ctx, attachment))) {
    const { bytes } = attachment;
    if (!bytes) throw new CliError("error.documentMissingBytes");
    return {
      promptText: buildFileSummaryPrompt({
        ...promptOptions,
        mediaType: attachment.mediaType,
        contentLength: textContent?.content.length ?? null,
      }),
      attachments: [
        {
          kind: attachment.kind === "image" ? "image" : "document",
          mediaType: attachment.mediaType,
          bytes,
          filename: attachment.filename,
        },
      ],
      assetFooterParts: [],
      textContent,
    };
  }

  let content = textContent?.content;
  let contentMediaType = attachment.mediaType;
  const assetFooterParts: string[] = [];
  if (!textContent) {
    if (!shouldMarkitdownConvertMediaType(attachment.mediaType)) {
      throw new CliError("error.attachUnsupported", {
        value: String(attachment.filename ?? "file"),
        mediaType: String(attachment.mediaType),
      });
    }
    const { markdown, usedOcr } = await convertAssetToMarkdown(ctx, attachment);
    if (!markdown) throw new CliError("error.preprocessMissingContent");
    content = markdown;
    contentMediaType = "text/markdown";
    assetFooterParts.push(`markitdown${usedOcr ? "+ocr" : ""}(${attachment.mediaType})`);
  }
  if (content === undefined) throw new CliError("error.assetPromptMissing");
  return {
    promptText: buildFileTextSummaryPrompt({
      ...promptOptions,
      originalMediaType: attachment.mediaType,
      contentMediaType,
      contentLength: content.length,
      content,
    }),
    attachments: [],
    assetFooterParts,
    textContent,
  };
}
