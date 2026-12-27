# Summarize

[![CI](https://img.shields.io/github/actions/workflow/status/steipete/summarize/ci.yml?branch=main&style=flat-square&label=ci)](https://github.com/steipete/summarize/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@steipete/summarize?style=flat-square)](https://www.npmjs.com/package/@steipete/summarize)
[![Node](https://img.shields.io/node/v/@steipete/summarize?style=flat-square)](https://nodejs.org/)
[![License](https://img.shields.io/github/license/steipete/summarize?style=flat-square)](LICENSE)

Summarize extracts clean text and produces summaries from web pages, files, YouTube videos, podcasts, and other audio or video. Use it from the Node.js CLI or from the Chrome Side Panel and Firefox Sidebar.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/steipete/summarize/main/docs/assets/summarize-extension-dark.png">
  <img src="https://raw.githubusercontent.com/steipete/summarize/main/docs/assets/summarize-extension.png" alt="Wikipedia’s Llama article beside the Summarize panel, with a short summary and an answer about why farmers use one guard llama.">
</picture>

<sub>Article and summary adapted from [Wikipedia contributors, “Llama”](https://en.wikipedia.org/w/index.php?title=Llama&oldid=1391460331). [Llama photo](https://commons.wikimedia.org/wiki/File:Llamas,_Vernagt-Stausee,_Italy.jpg) by Andrija12345678. [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).</sub>

## Install

Run the CLI once with npm.

```bash
npx -y @steipete/summarize --version
```

For repeated use, install with npm or Homebrew.

```bash
npm install --global @steipete/summarize
```

```bash
brew install summarize
```

The npm package requires Node.js 24 or newer. Homebrew installs Node.js for you. The [macOS archives on GitHub Releases](https://github.com/steipete/summarize/releases/latest) include their own runtime. See the [installation guide](docs/install.md) for optional media tools and platform notes.

## Quick start

Try a local extraction without an API key. The result goes to stdout.

```bash
printf 'Pickup at Oak Street at 19:45.\n' | summarize - --extract --plain --metrics off
```

For a summary, configure a [model provider](docs/llm.md) or select a CLI you already use.

```bash
summarize status
summarize "https://en.wikipedia.org/wiki/Llama" --cli codex --length short
```

That turns 5,300 words into 133:

```text
The llama (Lama glama) is a domesticated South American camelid descended mainly from
wild guanacos. Long central to Andean life, it has supplied transport, meat, fiber,
fertilizer, and cultural symbolism since pre-Columbian times; as a pack animal, it can
carry roughly 25-30% of its body weight for 8-13 km. Its camelid ancestors originated in
North America, migrated south about three million years ago, and later disappeared from
North America.

Llamas are intelligent, social herd animals with soft, low-lanolin wool, three-
compartment stomachs adapted to coarse food, and long intestines that conserve water.
They communicate through humming, alarm calls, posture, and spitting, though "spitting
at a human is a rare thing" when they are properly raised. Beyond farming, llamas serve
as livestock guardians and therapy animals, while their unusual antibodies have drawn
medical research interest.
```

<sub>Actual output. Source: [Wikipedia](https://en.wikipedia.org/wiki/Llama), CC BY-SA 4.0.</sub>

The default `auto` model chooses among configured providers. See the [quickstart](docs/quickstart.md) for files, media and JSON output.

### Languages

The CLI and Chrome/Firefox extension interfaces support English, German, French, Spanish, Italian, Brazilian Portuguese, Dutch, Polish, Russian, Japanese, Simplified Chinese, Traditional Chinese, Korean, and Turkish.

The interface follows your system or browser language, with English as the fallback. Use `--locale de` or `SUMMARIZE_LOCALE=de` for German CLI help and progress, or select **Interface language** in the extension’s options. Summary language stays independent:

```bash
summarize "https://example.com" --locale de --language japanese
```

The [localization guide](docs/localization.md) covers locale selection, translation glossaries, adding languages, and the CI checks that keep catalogs complete.

## What it handles

| Input                        | Processing path                                                        |
| ---------------------------- | ---------------------------------------------------------------------- |
| Web pages                    | Readability extraction, with optional Markdown and Firecrawl fallbacks |
| PDFs, images, and text files | File-aware extraction and model attachments where supported            |
| YouTube and podcasts         | Published transcripts first, then configured transcription fallbacks   |
| Audio and video              | Local or cloud transcription, with optional speaker labels             |
| Video slides                 | Scene-based frames, optional OCR, and timestamped output               |

Use `--extract` when you only need clean content, `--json` for a stable automation envelope, and `--slides` for video frames. The [command reference](docs/commands/index.md) documents every flag.

## Browser extension

Install [Summarize Side Panel from the Chrome Web Store](https://chromewebstore.google.com/detail/summarize/cejgnmmhbbpdmjnfppjdfkocebngehfg) to summarize the active tab, chat with its content, and work with video transcripts and slides.

Direct mode runs without a companion service. Browser media uses Chrome capabilities for local transcription and slide extraction; the optional daemon adds CLI model backends, native media tools, OCR, shared caches, and Firefox media support.

To pair the installed CLI, copy the token shown by the extension and run:

```bash
summarize daemon install --token <TOKEN>
```

See the [extension setup](apps/chrome-extension/README.md) and [architecture and troubleshooting guide](docs/chrome-extension.md).

## Media and slides

Summarize prefers existing captions and podcast transcripts before it transcribes media. Native `ffmpeg`, `yt-dlp`, and `tesseract` extend codec, YouTube slide, and OCR support; a bundled WebAssembly FFmpeg path covers common media without a native install.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/steipete/summarize/main/docs/assets/youtube-slides-dark.png">
  <img src="https://raw.githubusercontent.com/steipete/summarize/main/docs/assets/youtube-slides.png" alt="NASA’s Tour of the Moon paused over the South Pole–Aitken Basin beside two timestamped slide cards with captions.">
</picture>

<sub>Frames and caption excerpts from [Tour of the Moon 4K Redux](https://svs.gsfc.nasa.gov/4619/) by NASA’s Scientific Visualization Studio, visualization by Ernie Wright. [Public domain](https://science.nasa.gov/svs/svs-faq/) without the soundtrack.</sub>

The focused guides describe [YouTube extraction](docs/youtube.md), [media routing](docs/media.md), [slides](docs/slides.md), and [local ONNX transcription](docs/nvidia-onnx-transcription.md).

## Models and configuration

Model IDs use `provider/model` names. Summarize works with configured API providers, OpenAI-compatible endpoints, Ollama, OpenRouter free models, and authenticated coding CLIs such as Codex, Claude, Gemini, OpenClaw, GitHub Copilot, and Grok.

Save defaults in `~/.summarize/config.json`. Command-line flags take precedence. Read the [model guide](docs/llm.md), [automatic selection rules](docs/model-auto.md), [CLI provider guide](docs/cli.md), and [configuration reference](docs/config.md) for the full setup.

## Library

For programmatic extraction without the CLI dependency surface, install [`@steipete/summarize-core`](https://www.npmjs.com/package/@steipete/summarize-core):

```bash
npm install @steipete/summarize-core
```

The package exports focused content and prompt entry points. See the [core package README](packages/core/README.md) for usage.

See the [documentation index](docs/README.md) and the [Summarize skill](.agents/skills/summarize/SKILL.md) for automated workflows.

## Development

Requires Node.js 24 and the workspace's pinned pnpm version through Corepack.

```bash
pnpm install --frozen-lockfile
pnpm run build
pnpm run check
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for repository layout and extension workflows.

## License

MIT. See [LICENSE](LICENSE).
