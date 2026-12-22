import type { ExtractedLinkContent, FetchLinkContentOptions } from "../../../content/index.js";
import { type CliLocale, createCliTranslator } from "../../../locale.js";
import { formatBytes } from "../../../tty/format.js";
import { withBirdTip } from "../../bird.js";
import type { FinishLabel } from "../../finish-line-types.js";
import { buildSummaryFinishLabel } from "../../finish-line.js";
import { formatOptionalNumber, formatOptionalString } from "../../format.js";

export type UrlExtractionUi = {
  contentSizeLabel: string;
  viaSourceLabel: string;
  footerParts: string[];
  finishSourceLabel: FinishLabel | null;
};

export async function fetchLinkContentWithBirdTip({
  client,
  url,
  options,
  env,
}: {
  client: {
    fetchLinkContent: (
      url: string,
      options?: FetchLinkContentOptions,
    ) => Promise<ExtractedLinkContent>;
  };
  url: string;
  options: FetchLinkContentOptions;
  env: Record<string, string | undefined>;
}): Promise<ExtractedLinkContent> {
  try {
    return await client.fetchLinkContent(url, options);
  } catch (error) {
    throw withBirdTip(error, url, env);
  }
}

export function deriveExtractionUi(
  extracted: ExtractedLinkContent,
  locale: CliLocale = "en",
): UrlExtractionUi {
  const t = createCliTranslator(locale);
  const extractedContentBytes = Buffer.byteLength(extracted.content, "utf8");
  const contentSizeLabel = formatBytes(extractedContentBytes, locale);
  const { strategy, firecrawl, markdown, transcript } = extracted.diagnostics;
  const viaSources: string[] = [];
  const footerParts: string[] = [];
  if (strategy === "html") footerParts.push(strategy);
  if (
    strategy === "bird" ||
    strategy === "xurl" ||
    strategy === "twitter-syndication" ||
    strategy === "nitter"
  ) {
    viaSources.push(strategy === "nitter" ? "Nitter" : strategy);
    footerParts.push(strategy);
  }
  if (firecrawl.used) {
    viaSources.push("Firecrawl");
    footerParts.push("firecrawl");
  }
  const viaSourceLabel = viaSources.length ? `, ${viaSources.join("+")}` : "";
  if (markdown.used) {
    if (markdown.provider === "llm") {
      footerParts.push(t("footer.markdown", { source: markdown.notes ?? "html" }));
    } else {
      footerParts.push("markdown");
    }
  }
  if (transcript.textProvided) {
    footerParts.push(t("footer.transcript", { provider: transcript.provider ?? "unknown" }));
  }
  if (extracted.isVideoOnly && extracted.video) {
    footerParts.push(t("footer.video", { source: extracted.video.kind }));
  }

  const finishSourceLabel = buildSummaryFinishLabel({
    extracted: { diagnostics: extracted.diagnostics, wordCount: extracted.wordCount },
  });

  return {
    contentSizeLabel,
    viaSourceLabel,
    footerParts,
    finishSourceLabel,
  };
}

export function logExtractionDiagnostics(
  extracted: ExtractedLinkContent,
  log: (message: string) => void,
) {
  const { firecrawl, markdown, transcript } = extracted.diagnostics;
  log(
    `extract done strategy=${extracted.diagnostics.strategy} siteName=${formatOptionalString(
      extracted.siteName,
    )} title=${formatOptionalString(extracted.title)} transcriptSource=${formatOptionalString(
      extracted.transcriptSource,
    )}`,
  );
  log(
    `extract stats characters=${extracted.totalCharacters} words=${extracted.wordCount} transcriptCharacters=${formatOptionalNumber(
      extracted.transcriptCharacters,
    )} transcriptLines=${formatOptionalNumber(extracted.transcriptLines)}`,
  );
  log(
    `extract firecrawl attempted=${firecrawl.attempted} used=${firecrawl.used} notes=${formatOptionalString(
      firecrawl.notes ?? null,
    )}`,
  );
  log(
    `extract markdown requested=${markdown.requested} used=${markdown.used} provider=${formatOptionalString(
      markdown.provider ?? null,
    )} notes=${formatOptionalString(markdown.notes)}`,
  );
  log(
    `extract transcript textProvided=${transcript.textProvided} provider=${formatOptionalString(
      transcript.provider ?? null,
    )} attemptedProviders=${
      transcript.attemptedProviders.length > 0 ? transcript.attemptedProviders.join(",") : "none"
    } notes=${formatOptionalString(transcript.notes)}`,
  );
}
