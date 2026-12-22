---
title: summarize transcriber
permalink: /docs/commands/transcriber.html
kicker: command
summary: "Set up local ONNX transcription (Parakeet, Canary)."
---

# `summarize transcriber`

```text
summarize transcriber setup [--model parakeet|canary] [--theme <name>]
```

`summarize transcriber setup` checks the local command, model cache and Whisper installation. When neither ONNX command is configured, it prints an example `export` for the selected model. It leaves shell configuration and model files unchanged.

## How auto picks a transcriber

When `--transcriber auto` is set (default), summarize tries providers in this order:

1. **Groq** runs when `GROQ_API_KEY` is set.
2. **Local ONNX** (Parakeet or Canary), then `whisper.cpp` — fully offline. ONNX needs the env vars from this command.
3. **AssemblyAI / Gemini / OpenAI / FAL / Deepgram** — cloud fallbacks, in that order, gated by their respective API keys.

OpenAI uses `gpt-transcribe`. Set `OPENAI_WHISPER_BASE_URL` for a compatible server using `whisper-1`. See [OpenAI transcription](../media.md#openai-transcription).

## Subcommand

### `summarize transcriber setup`

`--model <name>`
: `parakeet` (default) or `canary`. Picks which ONNX model the printed snippet targets.

`--theme <name>`
: CLI theme override.

## Environment

`SUMMARIZE_ONNX_PARAKEET_CMD`
: Command to run Parakeet ONNX transcription. Use `{input}` as the audio-file placeholder.

`SUMMARIZE_ONNX_CANARY_CMD`
: Command to run Canary ONNX transcription. Use `{input}` as the audio-file placeholder.

`SUMMARIZE_TRANSCRIBER`
: Optional. Select the local stage with `auto`, `whisper`, `parakeet`, or `canary` without passing `--transcriber` every time.

## Examples

```bash
summarize transcriber setup
summarize transcriber setup --model canary
```

## See also

- [ONNX transcription](../nvidia-onnx-transcription.md) — how to actually install the model + runtime.
- [Transcript provider flow](../transcript-provider-flow.md) — full selection waterfall.
