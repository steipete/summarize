---
title: Quickstart
kicker: get started
summary: "Check the installation, choose a model and extract or summarize your first input."
---

# Quickstart

## Check the CLI

[Install Summarize](install.md), then run these commands in a terminal.

```bash
summarize --version
printf 'Pickup at Oak Street at 19:45.\n' | summarize - --extract --plain --metrics off
```

The second command reads stdin and prints `Pickup at Oak Street at 19:45.` It works offline without a model.

## Choose a model

Run `summarize status` to see the selected model, presets and available providers. To use automatic selection, configure a [provider](llm.md) such as OpenAI or Gemini. To use a [signed-in CLI](cli.md), pass its name with `--cli`.

```bash
summarize "https://en.wikipedia.org/wiki/Llama" --length short
summarize "https://en.wikipedia.org/wiki/Llama" --cli codex --length 3k
```

The default length is `long`. A numeric target such as `3k` means 3,000 characters. Short inputs can pass through unchanged. Add `--force-summary` to request a model call even for short inputs.

## Extract content

```bash
summarize "https://example.com" --extract --format md > article.md
summarize "https://youtu.be/I845O57ZSy4" --extract --youtube web --timestamps
```

`--extract` skips summarization. Transcription, OCR and explicit `--markdown-mode llm` conversion can still use remote services. The [extraction guide](extract-only.md) covers the output format and provider choices.

## Files and media

```bash
summarize ./report.pdf
summarize ./meeting.m4a --extract
summarize "https://youtu.be/I845O57ZSy4" --slides
```

Supported models can read a PDF directly. Other models may need [MarkItDown](install.md). For [YouTube](youtube.md) and [podcasts](media.md), Summarize looks for a published transcript before trying configured transcription providers. [Slides](slides.md) from YouTube require `yt-dlp`. Add `--slides-ocr` with Tesseract installed to read text from the frames.

For a collection, use the [Summarize skill](https://github.com/steipete/summarize/blob/main/.agents/skills/summarize/SKILL.md) to process one item at a time.

## JSON for scripts

```bash
printf 'Oak Street\n' | summarize - --extract --json --metrics off
```

Read `extracted.content` from the JSON on stdout. Extraction sets `summary` to `null`. Progress, warnings and errors go to stderr.

For piped input, both extraction and summaries report `input.kind` as `stdin`. If automatic model selection falls back to the original text, `llm` is `null`. Use `--force-summary` to get a nonzero exit when no model can summarize the input.

## Save defaults

Put defaults in `~/.summarize/config.json`. Explicit flags override them.

```json
{
  "model": "auto",
  "output": { "length": "long", "language": "en" }
}
```

See the [command reference](commands/summarize.md), [configuration guide](config.md) and [browser extension setup](chrome-extension.md).
