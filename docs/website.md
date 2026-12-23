---
title: "Website"
kicker: "modes"
summary: "Website extraction pipeline, flags, and fallbacks."
read_when:
  - "When changing website extraction behavior."
---

# Website mode

Use this for non-YouTube URLs.

## What it does

- The CLI and daemon read up to 32 MiB per page or feed and 50 MiB per remote file. They count bytes after decompression and stop the download if it exceeds the limit. For larger pages, save the article as text and use stdin.
- Extracts the article and normalizes it into clean text.
- If extraction looks blocked or too thin, it can retry via Firecrawl (Markdown).
  - Firecrawl applies to non-YouTube URLs only; YouTube URLs use the `--youtube` transcript path instead.
- If a page is effectively “video-only”, it may treat it as a video input (see `--video-mode`).
- A high-confidence primary YouTube embed is captioned automatically. Substantial pages combine labeled article and transcript sections; lightweight embed pages remain transcript-first.
- For HTML audio and video tracks, captions take priority on media pages and pages with fewer than 200 characters of article text. Podcast hosts, Open Graph and JSON-LD media types, and a player with a dedicated transcript section help identify media pages. Article metadata takes precedence over a clip described in the same structured data.
- On other pages the article comes first. A separate embedded transcript section follows when the captions contain at least 1,000 characters and the article does not already contain that transcript. Media pages also keep show notes of at least 2,000 characters alongside a distinct transcript of at least 1,000 characters. Short clips, such as a national anthem in an encyclopedia article, stay out of the result.
- `--embedded-video off|prefer|both` forces article-only, transcript-only, or combined handling. `auto` ignores ordinary YouTube links and ambiguous multiple embeds.
- `--video-mode transcript` prefers embedded media transcripts on pages with audio/video (captions → yt-dlp/Whisper fallback).
- For Markdown, the default `readability` mode extracts the article HTML before conversion. In summary mode the converter can use a configured model, with local MarkItDown as a fallback. [Extract mode](extract-only.md#markdown-conversion) requires `--markdown-mode llm` for model conversion.
- For [podcast episodes](media.md), published feed transcripts take precedence over audio transcription.

## Daemon

- `/v1/summarize` accepts `format: "markdown"` plus `markdownMode`/`preprocess` to return extracted Markdown (especially when `extractOnly: true`).

## Pages that load content with JavaScript

The CLI reads the HTML returned by the server. A page can contain enough text to look complete even when a script adds the details you need later.

To render locally, wait for those details in a browser, save the rendered article as text or Markdown, then run `summarize - < article.md`. This treats the article as stdin. To keep URL metadata and article extraction in a library integration, use `createLinkPreviewClient({ fetch })` from `@steipete/summarize-core/content` and have your fetch function return the rendered HTML for the requested page.

## Short content

- If extracted content is shorter than the requested summary length, summarize returns the content as-is.
- Use `--force-summary` to override and always run the LLM.

## Twitter/X

- In auto mode a tweet with detected media can trigger transcription. Use `--video-mode transcript` to request a transcript explicitly.
- Tweet text extraction prefers `xurl` when installed, falls back to `bird`, then Twitter Syndication API, then Nitter.
- `--video-mode transcript` still requests the tweet's audio transcript when text extraction uses the Syndication API; if no transcript is available, the extracted tweet text remains available.
- Syndication responses marked as truncated continue to the remaining extractors instead of treating a long-form tweet preview as complete content.

## Configuration

Use `--format text` for plain text. Set `FIRECRAWL_API_KEY` to enable Firecrawl and `--firecrawl always` to try it first. See the [command reference](commands/summarize.md) for all extraction flags and the [model guide](llm.md) for provider configuration.

For HTML-to-Markdown extraction, `extracted.diagnostics.markdown.provider` identifies `markitdown` for local conversion and `llm` for model conversion. Library converters may return `{ markdown, provider }`; existing string-returning converters retain the `llm` label.
