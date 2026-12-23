---
title: summarize
permalink: /
summary: "Extract text and summarize web pages, files, audio and video from a terminal or browser."
tagline: "Summarize web pages, files and media"
description: "Use the CLI, Chrome Side Panel or Firefox Sidebar to read an article, search a transcript or review video slides."
---

## Try it

```bash
summarize "https://en.wikipedia.org/wiki/Llama" --length short  # article
summarize "https://www.youtube.com/watch?v=<id>" --slides       # video + slides
summarize report.pdf --length long                              # file
summarize "https://en.wikipedia.org/wiki/Llama" --extract       # text only, no model
```

Summaries need a [model provider](llm.md) or a [CLI you're signed in to](cli.md), such as Codex or Claude. `summarize status` shows what's ready. `--extract` works without either.

## Guides

- [Install the CLI](install.md) and [run your first summary](quickstart.md).
- [Choose a provider](llm.md), [use a local model](ollama.md) or [use a signed-in CLI](cli.md).
- [Extract an article](website.md), [read YouTube captions](youtube.md) or [transcribe a recording](media.md).
- [Extract slides](slides.md) and [link to timestamps](timestamps.md).
- [Set up the browser extension](chrome-extension.md) or [configure defaults](config.md).
- [Look up commands and flags](commands/index.md).

## Project

[Source](https://github.com/steipete/summarize) · [Changelog](https://github.com/steipete/summarize/blob/main/CHANGELOG.md) · [MIT license](https://github.com/steipete/summarize/blob/main/LICENSE) · [Chrome Web Store](https://chromewebstore.google.com/detail/summarize/cejgnmmhbbpdmjnfppjdfkocebngehfg)
