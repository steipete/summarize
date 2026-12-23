---
title: summarize
permalink: /docs/commands/summarize.html
kicker: command
summary: "Main command. URL, file, or stdin → clean text → summary."
---

# `summarize`

```text
summarize [input] [flags]
```

Takes a URL, local file path, or `-` for stdin and produces a summary. With `--extract`, prints cleaned content instead of summarizing.

## Input

- **URL** — http/https. YouTube, podcast hosts, generic articles, raw media.
- **File path** — PDF, image, audio, video, plain text, Markdown, HTML.
- **`-`** — read content from stdin (text or binary).

Without input, `summarize` prints concise help and exits with status `1`. Use `summarize --help` for full help.

## Flags

### Extraction

`--extract`
: Print [extracted content](../extract-only.md) and skip summarization. Transcription, document OCR, speaker identification and explicit Markdown conversion can still call remote providers. The hidden alias `--extract-only` remains available.

`--format <format>`
: Choose `md`/`markdown` or `text`/`txt`/`plain`. The default is `text` for summaries and YouTube extraction. Other `--extract` inputs default to `md`.

`--firecrawl <mode>`
: `off`, `auto`, `always`. `auto` falls back to Firecrawl when local extraction looks blocked or thin. Needs `FIRECRAWL_API_KEY`.

`--preprocess <mode>`
: `off`, `auto`, `always`. Default `auto`. Controls `markitdown` usage for files. `always` only affects file inputs.
: Image-only PDFs can retry through OpenAI vision OCR when `OPENAI_API_KEY` is set. Set `MARKITDOWN_OCR_MODEL` to choose the OCR model, or `MARKITDOWN_OCR_DPI` to tune rendered page size.

`--markdown-mode <mode>`
: Requires `--format md`. Websites support `readability` (default), `auto` and `llm`. For YouTube, `llm` formats an untimed transcript and `off` leaves it unconverted. Other URLs reject `off` with `--format md`. For plain text, use `--format text` and omit `--markdown-mode`. Files and stdin accept only `llm` when the mode is explicit. The hidden `--markdown` alias is deprecated.

`--max-extract-characters <count>`
: Cap printed characters in `--extract` mode. Default: unlimited.

### YouTube / video

`--youtube <mode>`
: `auto`, `web`, `apify`, `yt-dlp`, `no-auto` (skip auto-generated captions). Default `auto`.

`--transcriber <name>`
: Select the local transcription stage: `auto`, `whisper`, `parakeet`, `canary`. Default `auto` — Groq still runs first when keyed, then local ONNX/`whisper.cpp`, then cloud fallbacks.

`--video-mode <mode>`
: `auto`, `transcript`, `understand`. `understand` prefers vision/video understanding when supported.

`--embedded-video <mode>`
: `auto`, `off`, `prefer`, `both`. Controls embedded YouTube handling on regular web pages: `off` keeps the article text only, `prefer` favors the video transcript, `both` combines labeled article + transcript sections. Default `auto` — uses only high-confidence primary embeds. See [Website mode](../website.md).

`--timestamps`
: Include timestamps in transcripts when available.

`--diarize [provider]`
: Add speaker labels to YouTube, local audio/video, or direct media URLs. Both `auto` and `elevenlabs` use ElevenLabs Scribe v2 and require `ELEVENLABS_API_KEY`.

`--identify-speakers` / `--no-identify-speakers`
: Resolve generic speaker labels using timestamp anchors, remembered mappings and optional OpenAI inference. Requires `--diarize` to identify speakers. See [speaker identification](../youtube.md#speaker-identification).

`--speaker-profile <name>`
: Select a reusable profile from `speakers.profiles` in the config file.

`--speaker-at <timestamp=name>`
: Name the speaker active at a timestamp. Repeat the flag for multiple speakers.

`--remember-speakers`
: Atomically persist resolved names, anchors, and a transcript-hash-guarded source mapping under the selected profile.

### Slides

`--slides [on|off]` / `--no-slides`
: Extract slides from a YouTube URL, direct video URL, or local video file and render inline alongside the summary. Combine with `--extract` to interleave slides in the full transcript. See [Slides mode](../slides.md).
: The optional value accepts boolean words (`on`/`off`, `true`/`false`, `yes`/`no`, `1`/`0`); anything else is rejected. Use `--no-slides` to disable slide extraction enabled in the config file for one run.

`--slides-ocr` / `--no-slides-ocr`
: Run OCR on extracted slides. Requires `tesseract`.
: Use `--no-slides-ocr` to disable configured slide OCR while retaining slide extraction.

`--slides-debug`
: Print slide image paths instead of rendering inline (useful in non-image terminals).

`--slides-dir <dir>`
: Output directory base. Default `./slides`.

`--slides-scene-threshold <value>`
: Scene detection threshold, `0.1`–`1.0`. Default `0.3`.

`--slides-max <count>`
: Cap on extracted slides. Default `6`.

`--slides-min-duration <seconds>`
: Minimum gap between slides. Default `2`.

### Summary control

`--length <length>`
: `short`, `medium`, `long`, `xl`, `xxl` (or `s`/`m`/`l`) or a character cap like `20000` or `20k`. Default `long`. Override globally via `output.length` in [Config](../config.md).

`--force-summary`
: Require a summary even for short inputs. If no model can produce one, the command exits with an error. Without this flag, automatic model selection can return the extracted text. In `--json` output, that fallback has `llm: null` and the text in `summary`.

`--language, --lang <language>`
: `auto`, `en`, `de`, `english`, `german`, … Default `auto` (matches source). Configurable via `output.language`.

`--locale <locale>`
: CLI interface language: `auto` plus the shipped UI locales (`en`, `de`, `fr`, `es`, `it`, `pt-BR`, `nl`, `pl`, `ru`, `ja`, `zh-Hans`, `zh-Hant`, `ko`, `tr`). Default follows the system locale with English fallback. `SUMMARIZE_LOCALE` also works. See [Localization](../localization.md).

`--prompt <text>` / `--prompt-file <path>`
: Override the summary prompt. Content is appended after the override.

### Models

`--model <model>`
: Model id. `auto`, `<config-preset>`, `cli/<provider>/<model>`, `xai/...`, `openai/...`, `nvidia/...`, `minimax/...`, `google/...`, `anthropic/...`, `zai/...`, `ollama/<model>` (local Ollama), `openclaw/<model>` (shorthand for `cli/openclaw/<model>`), or `openrouter/<author>/<slug>`. Default `auto`. See [LLM overview](../llm.md).

`--cli [provider]`
: Use a logged-in CLI provider: `claude`, `gemini`, `codex`, `agent`, `openclaw`, `opencode`, `copilot`, `agy`, `pi`, `devin`, `grok`. Equivalent to `--model cli/<provider>`. Without a value: enable CLI providers in auto-selection.

`--thinking <effort>`
: Reasoning effort. `none`, `low`, `medium`, `high`, `xhigh`, `max` (GPT-6 and current Claude models). Claude Opus and Sonnet 5.6 require adaptive thinking. Use `low` for minimal reasoning. Aliases: `off`, `min`, `med`, `mid`, `x-high`, `extra-high`. Affects reasoning-capable models on the dispatched provider (OpenAI, Anthropic Claude 4+, pi CLI).

`--service-tier <tier>`
: OpenAI service tier. `default`, `fast`, `priority`, `flex`. Maps to `service_tier` on the request.

`--fast`
: Shortcut for OpenAI `service_tier=priority`. Same effect as `--service-tier fast`.

`--max-output-tokens <count>`
: Hard cap for LLM output tokens. Accepts `2000`, `2k`. Overrides provider defaults.

`--retries <count>`
: LLM retry attempts after timeouts or transient API failures. `0`–`5`. Default `1`.

### Output

`--json`
: Structured JSON envelope on stdout. Includes prompt + metrics. Disables streaming.

`--stream <mode>`
: `auto`, `on`, `off`. Default `auto` (TTY-only). Disabled in `--json` mode.

`--plain`
: Keep raw text/Markdown — no ANSI/OSC rendering.

`--no-color`
: Disable ANSI colors.

`--width <columns>`
: Set the fallback column count when the terminal does not report its width. Markdown wraps one column early, with a minimum of 20 and a maximum of 120 columns.

`--theme <name>`
: Pick a CLI theme. Run `summarize --help` for the list. Env: `SUMMARIZE_THEME`.

### Cache

`--no-cache`
: Bypass the summary (LLM) cache. Media + transcript caches stay enabled.

`--no-media-cache`
: Disable the media download cache (`yt-dlp` outputs).

`--cache-stats`
: Print cache stats and exit.

`--clear-cache`
: Delete the cache database and exit.

See [Cache internals](../cache.md) for what's cached and where.

### Diagnostics

`--verbose`
: Detailed progress on stderr.

`--debug`
: Alias for `--verbose`. Also defaults `--metrics` to `detailed`.

`--metrics <mode>`
: `off`, `on`, `detailed`. Default `on`. Adds a compact second-line breakdown on stderr when `detailed`.

`--timeout <duration>`
: Per-operation timeout for content fetching and LLM requests (not an overall wall-clock deadline). `30`, `30s`, `2m`, `5000ms`. Default `2m`.

`-V`, `--version`
: Print version and exit.

## Examples

```bash
# Extract plain text or Markdown.
summarize "https://example.com" --extract --format text
summarize "https://example.com" --extract --format md

# YouTube transcript as cleanly-formatted Markdown.
summarize "https://www.youtube.com/watch?v=..." \
  --extract --format md --markdown-mode llm

# ElevenLabs diarization with verified speaker names.
summarize "https://www.youtube.com/watch?v=..." --extract \
  --diarize elevenlabs --identify-speakers \
  --speaker-profile my-podcast --speaker-at "0:12=Host Name" --remember-speakers

# Inline slides + summary.
summarize "https://www.youtube.com/watch?v=..." --slides

# Full transcript + inline slides.
summarize "https://www.youtube.com/watch?v=..." --slides --extract

# Hard caps + a specific model.
summarize "https://example.com" \
  --length 20k --max-output-tokens 2k --timeout 2m \
  --model openai/gpt-6-luna

# OpenAI fast tier with reasoning.
summarize "https://example.com" \
  --model openai/gpt-6.2-sol --fast --thinking medium

# Config preset (alias defined in ~/.summarize/config.json).
summarize "https://example.com" --model mymodel

# Strict JSON for scripts.
summarize "https://example.com" --json --verbose

# Summarize the clipboard.
pbpaste | summarize -
```

## Environment

The provider keys and binary paths picked up at runtime are listed in [LLM overview](../llm.md#env). `SUMMARIZE_MODEL` overrides the default model selection; `SUMMARIZE_THEME` picks the theme; `SUMMARIZE_LOCALE` picks the interface language.

## See also

- [LLM overview](../llm.md) — how `--model` resolves to a provider.
- [Website mode](../website.md), [YouTube](../youtube.md), [Media + podcasts](../media.md).
- [Cache](../cache.md), [Firecrawl](../firecrawl.md).
- [Config](../config.md) for persistent defaults.
