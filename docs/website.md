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

- Fetches the page HTML.
- Extracts the article and normalizes it into clean text.
- If extraction looks blocked or too thin, it can retry via Firecrawl (Markdown).
  - Firecrawl applies to non-YouTube URLs only; YouTube URLs use the `--youtube` transcript path instead.
- If a page is effectively “video-only”, it may treat it as a video input (see `--video-mode`).
- A high-confidence primary YouTube embed is captioned automatically. Substantial pages combine labeled article and transcript sections; lightweight embed pages remain transcript-first.
- `--embedded-video off|prefer|both` forces article-only, transcript-only, or combined handling. `auto` ignores ordinary YouTube links and ambiguous multiple embeds.
- `--video-mode transcript` prefers embedded media transcripts on pages with audio/video (captions → yt-dlp/Whisper fallback).
- With `--format md`, the CLI defaults to `--markdown-mode readability` (Readability article HTML as the Markdown input).
  - Use `--firecrawl always` to try Firecrawl first for non-YouTube URLs.
- With `--format md`, `--markdown-mode auto|llm|readability` can also convert HTML → Markdown via an LLM using the configured `--model` (no provider fallback).
- With `--format md`, `--markdown-mode auto` may fall back to `uvx markitdown` when available (disable with `--preprocess off`).
- For podcast URLs (Apple Podcasts, RSS, Spotify, and Xiaoyuzhou episodes), it downloads the episode audio and transcribes via Whisper (Groq first when configured, then local ONNX/`whisper.cpp`, then cloud fallbacks); progress shows “Downloading audio …” then “Transcribing …” (duration uses RSS hints or `ffprobe` when available).

Daemon note:

- `/v1/summarize` accepts `format: "markdown"` plus `markdownMode`/`preprocess` to return extracted Markdown (especially when `extractOnly: true`).

## Pages that load content with JavaScript

The CLI reads the HTML returned by the server. A page can contain enough text to look complete even when a script adds the details you need later.

To render locally, wait for those details in a browser, save the rendered article as text or Markdown, then run `summarize - < article.md`. This treats the article as stdin. To keep URL metadata and article extraction in a library integration, use `createLinkPreviewClient({ fetch })` from `@steipete/summarize-core/content` and have your fetch function return the rendered HTML for the requested page.

## Short content

- If extracted content is shorter than the requested summary length, summarize returns the content as-is.
- Use `--force-summary` to override and always run the LLM.

## Twitter/X

- Tweet audio transcription runs only with `--video-mode transcript` (auto mode skips yt-dlp for tweets).
- Tweet text extraction prefers `xurl` when installed, falls back to `bird`, then Twitter Syndication API, then Nitter.
- `--video-mode transcript` still requests the tweet's audio transcript when text extraction uses the Syndication API; if no transcript is available, the extracted tweet text remains available.
- Syndication responses marked as truncated continue to the remaining extractors instead of treating a long-form tweet preview as complete content.

## Flags

- `--firecrawl off|auto|always`
- `--format md|text` (default: `text`)
- `--language, --lang <language>` (default: `auto`; match source language)
- `--markdown-mode off|auto|llm|readability` (default: `readability`; only affects `--format md` for non-YouTube URLs)
- `--preprocess off|auto|always` (default: `auto`; controls markitdown usage; `always` only affects file inputs)
- `--video-mode auto|transcript|understand` (only affects video inputs / video-only pages)
- `--embedded-video auto|off|prefer|both` (default: `auto`; automatic mode uses captions only)
- Plain-text mode: use `--format text`.
- `--timeout 30s|30|2m|5000ms` (default: `2m`)
- `--extract` (print extracted content; no summary LLM call)
- `--json` (emit a single JSON object)
- `--verbose` (progress + which extractor was used)
- `--metrics off|on|detailed` (default: `on`; `detailed` adds a compact 2nd-line breakdown on stderr)

## API keys

- Optional: `FIRECRAWL_API_KEY` (for Firecrawl fallback / `--firecrawl always`)
- Optional: `XAI_API_KEY` / `OPENAI_API_KEY` / `GEMINI_API_KEY` (also accepts `GOOGLE_GENERATIVE_AI_API_KEY` / `GOOGLE_API_KEY`) (required only when `--markdown-mode llm` is used, or when `--markdown-mode auto` falls back to LLM conversion)

For HTML-to-Markdown extraction, `extracted.diagnostics.markdown.provider` identifies `markitdown` for local conversion and `llm` for model conversion. Library converters may return `{ markdown, provider }`; existing string-returning converters retain the `llm` label.
