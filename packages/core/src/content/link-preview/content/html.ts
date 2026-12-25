import { extractYouTubeVideoId, isYouTubeUrl, isYouTubeVideoUrl } from "../../url.js";
import type { MarkdownDiagnostics } from "../types.js";
import { extractArticleContent, sanitizeHtmlForMarkdownConversion } from "./article.js";
import { normalizeForPrompt } from "./cleaner.js";
import {
  MIN_HTML_CONTENT_CHARACTERS,
  MIN_METADATA_DESCRIPTION_CHARACTERS,
  MIN_READABILITY_CONTENT_CHARACTERS,
  READABILITY_RELATIVE_THRESHOLD,
} from "./constants.js";
import { composePageContent, resolvePageMedia, type PageExtractionContext } from "./page-media.js";
import { extractMetadataFromHtml } from "./parsers.js";
import { isPodcastHost, isPodcastLikeJsonLdType } from "./podcast-utils.js";
import { extractReadabilityFromHtml, toReadabilityHtml } from "./readability.js";
import type { ExtractedLinkContent, MarkdownMode } from "./types.js";
import {
  ensureTranscriptDiagnostics,
  finalizeExtractedLinkContent,
  pickFirstText,
} from "./utils.js";
import { extractYouTubeShortDescription } from "./youtube.js";

const LEADING_CONTROL_PATTERN = /^[\s\p{Cc}]+/u;

function stripLeadingTitle(content: string, title: string | null | undefined): string {
  if (!(content && title)) {
    return content;
  }

  const normalizedTitle = title.trim();
  if (normalizedTitle.length === 0) {
    return content;
  }

  const trimmedContent = content.trimStart();
  if (!trimmedContent.toLowerCase().startsWith(normalizedTitle.toLowerCase())) {
    return content;
  }

  return trimmedContent.slice(normalizedTitle.length).replace(LEADING_CONTROL_PATTERN, "");
}

export async function buildResultFromHtmlDocument(
  options: PageExtractionContext & {
    html: string;
    markdownMode: MarkdownMode;
    readabilityCandidate: Awaited<ReturnType<typeof extractReadabilityFromHtml>> | null;
    isNormalizedRedditThread?: boolean;
    mediaHtml?: string;
  },
): Promise<ExtractedLinkContent> {
  const {
    url,
    html,
    cacheMode,
    maxCharacters,
    firecrawlDiagnostics,
    markdownRequested,
    markdownMode,
    timeoutMs,
    deps,
    readabilityCandidate,
    isNormalizedRedditThread = false,
    mediaHtml = html,
  } = options;
  const extractionStartedAt = Date.now();
  if (isYouTubeVideoUrl(url) && !extractYouTubeVideoId(url)) {
    throw new Error("Invalid YouTube video id in URL");
  }

  const { title, description, siteName, jsonLd, mediaPage } = extractMetadataFromHtml(html, url);
  const mergedTitle = pickFirstText([jsonLd?.title, title]);
  const mergedDescription = pickFirstText([jsonLd?.description, description]);
  const isPodcastJsonLd = isPodcastLikeJsonLdType(jsonLd?.type);
  const readability = readabilityCandidate ?? (await extractReadabilityFromHtml(html, url));
  const readabilityText = readability?.text ? normalizeForPrompt(readability.text) : "";
  const readabilityHtml = toReadabilityHtml(readability);

  const normalizedSegmentsFromHtml = normalizeForPrompt(
    extractArticleContent(html, { preserveShortSegments: isNormalizedRedditThread }),
  );
  const normalizedSegmentsFromReadabilityHtml = readabilityHtml
    ? normalizeForPrompt(extractArticleContent(readabilityHtml))
    : "";
  const isReadable = (text: string) =>
    !isNormalizedRedditThread &&
    text.length >= MIN_READABILITY_CONTENT_CHARACTERS &&
    (normalizedSegmentsFromHtml.length < MIN_HTML_CONTENT_CHARACTERS ||
      text.length >= normalizedSegmentsFromHtml.length * READABILITY_RELATIVE_THRESHOLD);
  const preferReadabilityHtml = isReadable(normalizedSegmentsFromReadabilityHtml);
  const normalizedSegments = preferReadabilityHtml
    ? normalizedSegmentsFromReadabilityHtml
    : normalizedSegmentsFromHtml;
  const preferReadabilityText = !preferReadabilityHtml && isReadable(readabilityText);
  const preferReadability = preferReadabilityHtml || preferReadabilityText;
  const effectiveNormalized = preferReadabilityText ? readabilityText : normalizedSegments;
  const media = await resolvePageMedia(options, mediaHtml, extractionStartedAt);
  const descriptionCandidate = mergedDescription ? normalizeForPrompt(mergedDescription) : "";
  const preferDescription =
    !(
      media.transcriptResolution.source === "embedded" &&
      effectiveNormalized.length >= MIN_HTML_CONTENT_CHARACTERS
    ) &&
    descriptionCandidate.length >= MIN_METADATA_DESCRIPTION_CHARACTERS &&
    (isPodcastJsonLd ||
      isPodcastHost(url) ||
      (!preferReadability &&
        (effectiveNormalized.length < MIN_HTML_CONTENT_CHARACTERS ||
          descriptionCandidate.length >=
            effectiveNormalized.length * READABILITY_RELATIVE_THRESHOLD)));
  const effectiveNormalizedWithDescription = preferDescription
    ? descriptionCandidate
    : effectiveNormalized;
  const { video } = media;

  const youtubeDescription =
    media.transcriptResolution.text === null ? extractYouTubeShortDescription(mediaHtml) : null;
  let articleContent = youtubeDescription
    ? normalizeForPrompt(youtubeDescription)
    : effectiveNormalizedWithDescription;
  if (articleContent === normalizedSegments) {
    articleContent = stripLeadingTitle(articleContent, mergedTitle ?? title);
  }

  const markdownDiagnostics: MarkdownDiagnostics = await (async () => {
    const unused = (notes: string | null): MarkdownDiagnostics => ({
      requested: markdownRequested,
      used: false,
      provider: null,
      notes,
    });
    if (!markdownRequested) return unused(null);
    if (isYouTubeUrl(url)) return unused("Skipping Markdown conversion for YouTube URLs");
    if (!deps.convertHtmlToMarkdown) return unused("No HTML→Markdown converter configured");
    try {
      const useReadability =
        markdownMode === "readability" && readabilityHtml && !isNormalizedRedditThread;
      const htmlForMarkdown = useReadability ? readabilityHtml : html;
      const sanitizedHtml = sanitizeHtmlForMarkdownConversion(htmlForMarkdown);
      const conversion = await deps.convertHtmlToMarkdown({
        url,
        html: sanitizedHtml,
        title: mergedTitle ?? title,
        siteName,
        timeoutMs,
      });
      const markdown = typeof conversion === "string" ? conversion : conversion.markdown;
      const provider = typeof conversion === "string" ? "llm" : conversion.provider;
      const normalizedMarkdown = normalizeForPrompt(markdown);
      if (normalizedMarkdown.length === 0) {
        return unused("HTML→Markdown conversion returned empty content");
      }

      articleContent = normalizedMarkdown;
      return {
        requested: true,
        used: true,
        provider,
        notes: useReadability ? "Readability HTML used for markdown input" : null,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return unused(`HTML→Markdown conversion failed: ${message}`);
    }
  })();

  const { baseContent, contentSections, embeddedVideo, transcriptResolution } = composePageContent(
    articleContent,
    media,
    { mediaPage, articleText: effectiveNormalized },
  );
  const isVideoOnly =
    media.mode !== "off" &&
    !transcriptResolution.text &&
    embeddedVideo.source !== "track" &&
    articleContent.length < MIN_HTML_CONTENT_CHARACTERS &&
    video !== null;

  return finalizeExtractedLinkContent({
    url,
    baseContent,
    contentSections,
    maxCharacters,
    title: mergedTitle ?? title,
    description: mergedDescription ?? description,
    siteName,
    transcriptResolution,
    video,
    isVideoOnly,
    diagnostics: {
      strategy: "html",
      firecrawl: firecrawlDiagnostics,
      markdown: markdownDiagnostics,
      transcript: ensureTranscriptDiagnostics(transcriptResolution, cacheMode ?? "default"),
      embeddedVideo,
    },
  });
}
