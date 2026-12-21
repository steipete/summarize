import type { SlideTimelineEntry } from "./text-types.js";

const SLIDE_TAG_PATTERN = /^\[[^\]]*slide[^\d\]]*(\d+)[^\]]*\]\s*(.*)$/i;
const SLIDE_LABEL_PATTERN =
  /^(?:\[)?slide\s+(\d+)(?:\s*(?:\/|of)\s*\d+)?(?:\])?(?:\s*[\u00b7:-]\s*.*)?$/i;
const TITLE_LABEL_PATTERN = /^(?:title|headline)\s*:\s*(.*)$/i;
const isSlideMarker = (line: string) =>
  SLIDE_TAG_PATTERN.test(line) || SLIDE_LABEL_PATTERN.test(line);
const TITLE_ONLY_MAX_CHARS = 80;

const collapseLineWhitespace = (value: string): string => value.replace(/\s+/g, " ").trim();

const deriveHeadlineFromBody = (body: string): string | null => {
  const cleaned = collapseLineWhitespace(body);
  if (!cleaned) return null;
  const firstSentence = cleaned.split(/[.!?]/)[0] ?? "";
  const clause = firstSentence.split(/[,;:\u2013\u2014-]/)[0] ?? firstSentence;
  const words = clause.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return null;
  const title = words.slice(0, 6).join(" ");
  return title.replace(/[,:;-]+$/g, "").trim() || null;
};

export const isTitleOnlySlideText = (value: string): boolean => {
  const trimmed = value.trim();
  if (!trimmed) return true;
  const lines = trimmed
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length !== 1) return false;
  if (trimmed.length > TITLE_ONLY_MAX_CHARS) return false;
  if (/[.!?]/.test(trimmed)) return false;
  return true;
};

export const isInterludeSlideText = (value: string): boolean => {
  const normalized = value
    .trim()
    .split("\n")
    .map((line) => line.trim().replace(/^#{1,6}\s+/, ""))
    .filter(Boolean)
    .join(" ");
  return normalized.toLowerCase() === "interlude";
};

export const stripSlideTitleList = (markdown: string): string => {
  if (!markdown.trim()) return markdown;
  const lines = markdown.split("\n");
  const out: string[] = [];
  let skipNextTitle = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (isSlideMarker(trimmed)) {
      skipNextTitle = true;
      continue;
    }
    if (skipNextTitle) {
      if (!trimmed) continue;
      skipNextTitle = false;
      if (isTitleOnlySlideText(trimmed)) continue;
    }
    out.push(line);
  }
  return out.join("\n");
};

export const splitSlideTitleFromText = ({
  text,
}: {
  text: string;
  slideIndex: number;
  total: number;
}): { title: string | null; body: string } => {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !isSlideMarker(line));
  let title: string | null = null;
  let bodyLines = lines;

  const takeTitle = (index: number, value: string) => {
    title = collapseLineWhitespace(value || lines[index + 1] || "") || null;
    bodyLines = lines.filter((_, i) => i !== index && (value !== "" || i !== index + 1));
  };

  // An explicit label takes precedence even when it follows a Markdown heading.
  const label = lines.findIndex((line) => TITLE_LABEL_PATTERN.test(line));
  if (label >= 0) takeTitle(label, lines[label].replace(TITLE_LABEL_PATTERN, "$1"));
  if (!title) {
    for (const [index, line] of lines.entries()) {
      const heading = line.match(/^#{1,6}\s+(.+)/);
      if (!heading) continue;
      const text = collapseLineWhitespace(heading[1]);
      takeTitle(index, text.replace(TITLE_LABEL_PATTERN, "$1"));
      break;
    }
  }
  if (!title && lines.length > 1) {
    const index = lines.findIndex(isTitleOnlySlideText);
    if (index === 0 || (index > 0 && !lines.slice(index + 1).some(isTitleOnlySlideText))) {
      takeTitle(index, lines[index]);
    }
  }

  const body = bodyLines
    .map((line) => line.replace(/^#{1,6}\s+/, ""))
    .join("\n")
    .trim();
  if (!title && body) {
    title = deriveHeadlineFromBody(body);
  }
  return { title, body };
};

export const ensureSlideTitleLine = ({
  text,
}: {
  text: string;
  slide: SlideTimelineEntry;
  total: number;
}): string => {
  return text
    .trim()
    .split("\n")
    .map((line) => line.replace(/^(#{1,6})([^#\s])/, "$1 $2"))
    .join("\n");
};

export function findSlidesSectionStart(markdown: string): number | null {
  if (!markdown) return null;
  const heading = markdown.match(/^#{1,3}\s+Slides\b.*$/im);
  const tag = markdown.match(/^\[slide:\d+\]/im);
  const label = markdown.match(/^\s*slide\s+\d+(?:\s*(?:\/|of)\s*\d+)?(?:\s*[\u00b7:-].*)?$/im);
  const indexes = [heading?.index, tag?.index, label?.index].filter(
    (idx): idx is number => idx != null,
  );
  if (indexes.length === 0) return null;
  return Math.min(...indexes);
}

export function splitSummaryFromSlides(markdown: string): {
  summary: string;
  slidesSection: string | null;
} {
  const start = findSlidesSectionStart(markdown);
  if (start == null) return { summary: markdown.trim(), slidesSection: null };
  const summary = markdown.slice(0, start).trim();
  const slidesSection = markdown.slice(start);
  return { summary, slidesSection };
}

export function parseSlideSummariesFromMarkdown(markdown: string): Map<number, string> {
  const result = new Map<number, string>();
  if (!markdown.trim()) return result;
  const start = findSlidesSectionStart(markdown);
  if (start == null) return parseInlineSlideSummaries(markdown);
  const slice = markdown.slice(start);
  const lines = slice.split("\n");
  let currentIndex: number | null = null;
  let buffer: string[] = [];
  let sawBlankAfterMarker = false;
  let sawBlankAfterTitle = false;
  const hasFutureMarker = (start: number) =>
    lines.slice(start).some((line) => isSlideMarker(line.trim()));
  const flush = () => {
    if (currentIndex == null) return;
    const text = buffer
      .map((line) => collapseLineWhitespace(line))
      .join("\n")
      .trim();
    result.set(currentIndex, text);
    currentIndex = null;
    buffer = [];
    sawBlankAfterMarker = false;
    sawBlankAfterTitle = false;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();
    const heading = trimmed.match(/^#{1,3}\s+\S/);
    if (
      heading &&
      (currentIndex == null ||
        buffer.length > 0 ||
        sawBlankAfterMarker ||
        /^#{3}\s+\S/.test(trimmed)) &&
      !trimmed.toLowerCase().startsWith("### slides")
    ) {
      flush();
      break;
    }
    const match = trimmed.match(SLIDE_TAG_PATTERN) ?? trimmed.match(SLIDE_LABEL_PATTERN);
    if (match) {
      flush();
      const index = Number.parseInt(match[1], 10);
      if (!Number.isFinite(index) || index <= 0) continue;
      currentIndex = index;
      const rest = match[2]?.trim();
      if (rest) buffer.push(rest);
      continue;
    }
    if (currentIndex == null) continue;
    if (!trimmed) {
      if (buffer.length === 0) {
        sawBlankAfterMarker = true;
      }
      if (buffer.length === 1 && isTitleOnlySlideText(buffer[0] ?? "")) {
        sawBlankAfterTitle = true;
      }
      continue;
    }
    if (
      sawBlankAfterTitle &&
      buffer.length === 1 &&
      isTitleOnlySlideText(buffer[0] ?? "") &&
      (!/^#{1,6}\s+\S/.test(buffer[0]?.trim() ?? "") || isInterludeSlideText(buffer[0] ?? "")) &&
      !isTitleOnlySlideText(trimmed) &&
      !hasFutureMarker(i)
    ) {
      flush();
      break;
    }
    sawBlankAfterMarker = false;
    sawBlankAfterTitle = false;
    buffer.push(trimmed);
  }
  flush();
  return result;
}

function parseInlineSlideSummaries(markdown: string): Map<number, string> {
  const result = new Map<number, string>();
  const matches = Array.from(markdown.matchAll(/\[slide:(\d+)\]/gi));
  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i];
    const index = Number.parseInt(match?.[1] ?? "", 10);
    if (!Number.isFinite(index) || index <= 0) continue;
    const start = (match.index ?? 0) + match[0].length;
    const end = matches[i + 1]?.index ?? markdown.length;
    const segment = markdown
      .slice(start, end)
      .replace(/^\s*[:\-\u2013\u2014]?\s*/, "")
      .trim();
    result.set(index, segment);
  }
  return result;
}

export function extractSlideMarkers(markdown: string): number[] {
  if (!markdown.trim()) return [];
  const indexes: number[] = [];
  const regex = /\[[^\]]*slide[^\d\]]*(\d+)[^\]]*\]/gi;
  for (const match of markdown.matchAll(regex)) {
    const index = Number.parseInt(match[1], 10);
    if (Number.isFinite(index) && index > 0) indexes.push(index);
  }
  return indexes;
}

export function normalizeSummarySlideHeadings(markdown: string): string {
  if (!markdown.trim()) return markdown;
  if (!/\[slide:\d+\]/i.test(markdown)) return markdown;
  const deleteMarker = "__SUMMARIZE_DELETE__";
  const lines: string[] = [];
  for (const line of markdown.split("\n")) {
    const trimmed = line.trim();
    const headingSlideMatch = trimmed.match(
      /^#{1,6}\s*(\[[^\]]*slide[^\d\]]*\d+[^\]]*\])\s*(.*)$/i,
    );
    if (!headingSlideMatch) {
      lines.push(line);
      continue;
    }
    lines.push(headingSlideMatch[1] ?? "");
    const rest = (headingSlideMatch[2] ?? "").replace(/^\[[\d:\s.\-\u2013\u2014]+\]\s*/, "").trim();
    if (rest) {
      lines.push(`## ${rest.replace(/^#{1,6}\s*/, "")}`);
    }
  }
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (!SLIDE_TAG_PATTERN.test(line.trim())) continue;
    for (let k = i + 1; k < lines.length; k += 1) {
      const candidate = lines[k] ?? "";
      const trimmed = candidate.trim();
      if (!trimmed) continue;
      if (SLIDE_LABEL_PATTERN.test(trimmed)) {
        lines[k] = deleteMarker;
        continue;
      }
      const labelMatch = trimmed.match(TITLE_LABEL_PATTERN);
      if (labelMatch) {
        const labelText = collapseLineWhitespace(labelMatch[1] ?? "").trim();
        lines[k] = labelText ? `## ${labelText}` : deleteMarker;
      }
      break;
    }
  }
  return lines.filter((line) => line !== deleteMarker).join("\n");
}
