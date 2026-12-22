import { applyContentBudget } from "@steipete/summarize-core/content";
import { CliError } from "../../../locale.js";
import { type AssetAttachment, shouldMarkitdownConvertMediaType } from "../../attachments.js";
import type { ExtractDiagnosticsForFinishLine } from "../../finish-line.js";
import { type AssetConversionContext, convertAssetToMarkdown, readAssetText } from "./content.js";

export type AssetExtractContext = AssetConversionContext & {
  preprocessMode: "off" | "auto" | "always";
};

export type AssetExtractResult = {
  content: string;
  diagnostics: ExtractDiagnosticsForFinishLine;
};

const baseDiagnostics: ExtractDiagnosticsForFinishLine = {
  strategy: "html",
  firecrawl: { used: false },
  markdown: { used: false, provider: null },
  transcript: { textProvided: false, provider: null },
};

export async function extractAssetContent({
  ctx,
  attachment,
  maxCharacters,
}: {
  ctx: AssetExtractContext;
  attachment: AssetAttachment;
  maxCharacters?: number | null;
}): Promise<AssetExtractResult> {
  const budget = (content: string) =>
    typeof maxCharacters === "number"
      ? applyContentBudget(content, maxCharacters).content
      : content;
  const textContent = readAssetText(attachment);
  if (textContent) {
    return {
      content: budget(textContent.content),
      diagnostics: baseDiagnostics,
    };
  }

  if (attachment.kind === "image") {
    const name = attachment.filename ?? "image";
    throw new CliError("error.noExtractableText", {
      name,
      mediaType: attachment.mediaType,
    });
  }

  if (!attachment.bytes) {
    throw new CliError("error.extractMissingBytes");
  }

  if (ctx.preprocessMode === "off") {
    throw new CliError("error.extractBinary", { mediaType: attachment.mediaType });
  }
  if (!shouldMarkitdownConvertMediaType(attachment.mediaType)) {
    const name = attachment.filename ?? "file";
    throw new CliError("error.extractUnsupported", {
      name,
      mediaType: attachment.mediaType,
    });
  }
  const { markdown, usedOcr } = await convertAssetToMarkdown(ctx, attachment);

  return {
    content: budget(markdown),
    diagnostics: {
      ...baseDiagnostics,
      markdown: { used: true, provider: null, notes: usedOcr ? "markitdown+ocr" : "markitdown" },
    },
  };
}
