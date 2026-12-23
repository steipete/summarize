---
title: "Config"
kicker: "get started"
summary: "Config file location, precedence, and schema."
read_when:
  - "When adding config keys or defaults."
---

# Config

`summarize` supports an optional JSON config file for defaults.

## Location

Default path:

- `~/.summarize/config.json`

## Status

Inspect the effective model selection and positive provider setup:

```bash
summarize status
summarize status --verbose
summarize status --probe
summarize status --json
```

The command omits missing providers and never prints secret values. API providers appear as
`configured` when an effective key is present. Enabled CLI providers appear as `available` when
their executable can be resolved. `--probe` checks supported OpenAI-compatible/local model-list
endpoints without running inference and marks successful providers as `usable`.

## Precedence

For `model`:

1. CLI flag `--model`
2. Env `SUMMARIZE_MODEL`
3. Config file `model`
4. Built-in default (`auto`)

For output language:

1. CLI flag `--language` / `--lang`
2. Config file `output.language` (preferred) or `language` (legacy)
3. Built-in default (`auto` = match source content language)

For output length:

1. CLI flag `--length`
2. Config file `output.length`
3. Built-in default (`long`)

See `docs/language.md` for supported values.

For prompt:

1. CLI flag `--prompt` / `--prompt-file`
2. Config file `prompt`
3. Built-in default prompt

For the content and LLM request timeout:

1. CLI flag `--timeout`
2. Config file `timeout` (for example `"timeout": "5m"`; same values as the flag: `30s`, `2m`, `5000ms`)
3. Built-in default `2m`

For environment variables:

1. Process environment variables
2. Config file `env`
3. Legacy config file `apiKeys` (mapped to env names)

For UI theme:

1. CLI flag `--theme`
2. Env `SUMMARIZE_THEME`
3. Config file `ui.theme`
4. Built-in default (`aurora`)

## Format

`~/.summarize/config.json`:

```json
{
  "model": { "id": "google/gemini-3-flash" },
  "env": { "OPENAI_API_KEY": "sk-..." },
  "output": { "language": "auto", "length": "long" },
  "prompt": "Explain like I am five.",
  "ui": { "theme": "ember" }
}
```

`output.length` accepts the same values as `--length`:

- Presets: `short`, `medium`, `long`, `xl`, `xxl`
- Shorthand: `s`, `m`, `l`
- Character targets: `1500`, `20k`, `20000`

Shorthand (equivalent):

```json
{
  "model": "google/gemini-3-flash"
}
```

`model` can also be auto:

```json
{
  "model": { "mode": "auto" }
}
```

Shorthand (equivalent):

```json
{
  "model": "auto"
}
```

## Prompt

`prompt` replaces the built-in summary instructions (same behavior as `--prompt`).

Example:

```json
{
  "prompt": "Explain for a kid. Short sentences. Simple words."
}
```

## Environment defaults

Set any env var in config (process env still wins):

The resolved environment also applies to whisper.cpp binary lookup and transcription child processes.

```json
{
  "env": {
    "ASSEMBLYAI_API_KEY": "...",
    "OPENAI_API_KEY": "sk-...",
    "OPENROUTER_API_KEY": "sk-or-...",
    "FIRECRAWL_API_KEY": "...",
    "CUSTOM_FLAG": "1"
  }
}
```

Legacy shortcut (still supported):

```json
{
  "apiKeys": {
    "openai": "sk-...",
    "nvidia": "...",
    "minimax": "...",
    "groq": "gsk-...",
    "assemblyai": "...",
    "elevenlabs": "...",
    "anthropic": "sk-ant-...",
    "google": "...",
    "openrouter": "sk-or-...",
    "xai": "...",
    "zai": "...",
    "apify": "...",
    "firecrawl": "...",
    "fal": "..."
  }
}
```

## Cache

Configure the on-disk SQLite cache (extracted content, transcripts, summaries).

```json
{
  "cache": {
    "enabled": true,
    "maxMb": 512,
    "ttlDays": 30,
    "path": "~/.summarize/cache.sqlite",
    "media": {
      "enabled": true,
      "maxMb": 2048,
      "ttlDays": 7,
      "path": "~/.summarize/cache/media",
      "verify": "size"
    }
  }
}
```

Notes:

- `cache.media` controls the **media file** cache (yt-dlp downloads).
- `--no-cache` bypasses summary caching only (LLM output); extract/transcript caches still apply. Use `--no-media-cache` for media.
- `verify`: `size` (default), `hash`, or `none`.

## UI theme

Set a default CLI theme:

```json
{
  "ui": { "theme": "moss" }
}
```

## Slides defaults

Enable slides by default and tune extraction parameters:

```json
{
  "slides": {
    "enabled": true,
    "ocr": false,
    "dir": "slides",
    "sceneThreshold": 0.3,
    "max": 20,
    "minDuration": 2
  }
}
```

Daemon slide requests inherit `sceneThreshold`, `max`, and `minDuration` from
config. An explicit request value takes precedence. Changes apply on the next
request. The browser controls whether to extract slides and run OCR. For API
clients, set `slidesOcr: true` to request OCR. OCR requires Tesseract on the
daemon host. The config settings `slides.ocr`, `slides.enabled`, and `slides.dir`
apply only to CLI runs. The daemon writes slides under `~/.summarize/slides`. Browser
media mode uses its own extraction settings.

## Speaker identification

Define reusable names and context for diarized YouTube transcripts:

```json
{
  "speakers": {
    "defaultProfile": "modern-wisdom",
    "autoIdentify": true,
    "model": "openai/gpt-6.2-sol",
    "minimumConfidence": 0.85,
    "profiles": {
      "modern-wisdom": {
        "host": "Chris Williamson",
        "knownSpeakers": ["Chris Williamson"],
        "context": "Modern Wisdom podcast. Chris Williamson is the host."
      }
    }
  }
}
```

Run with `--diarize`, then use `--speaker-profile`, repeatable `--speaker-at <timestamp=name>`, and
`--remember-speakers` to verify and persist a video's label mapping. `autoIdentify` enables identity
resolution whenever diarization is requested. `--no-identify-speakers` disables it for one run.

Remembered mappings live under `speakers.sources["youtube:<video-id>"]`. They include a transcript hash
and are ignored if provider output changes. Profile-level `model`, `minimumConfidence`, and `autoIdentify`
override the corresponding top-level speaker settings.

## Logging (daemon)

Enable JSON log files for the daemon:

```json
{
  "logging": {
    "enabled": true,
    "level": "info",
    "format": "json",
    "file": "~/.summarize/logs/daemon.jsonl",
    "maxMb": 10,
    "maxFiles": 3
  }
}
```

Notes:

- Default: logging is off.
- `format`: `json` (default) or `pretty`.
- `maxMb` is per file; `maxFiles` controls rotation (ring).
- File logging is best-effort: a write or directory-creation failure does not terminate the daemon. Each write ensures its directory exists, including after the directory is removed while the daemon is running.
- Extension “Extended logging” sends full input/output to daemon logs (large). Cache hits skip content logging.

## Presets

The built-in names `claude` and `sonnet` select `anthropic/claude-sonnet-5-6`. Use `opus` for `anthropic/claude-opus-5-6`. A preset you define with the same name takes precedence.

Define presets you can select via `--model <preset>`:

```json
{
  "models": {
    "small": { "id": "openai/gpt-6-luna" },
    "or-free": {
      "rules": [
        {
          "candidates": [
            "openrouter/google/gemini-2.0-flash-exp:free",
            "openrouter/meta-llama/llama-3.3-70b-instruct:free"
          ]
        }
      ]
    }
  }
}
```

Notes:

- `auto` is reserved and can’t be defined as a preset.
- `free` is built-in (OpenRouter `:free` candidates). Override it by defining `models.free` in your config, or regenerate it via `summarize refresh-free`.
- `gpt-fast` and `fast` remain compatibility aliases for OpenAI GPT-6.2 Sol Fast mode. Prefer `model: "openai/gpt-6.2-sol"` plus `openai.serviceTier` / `openai.thinking`. `codex-fast` is the explicit Codex CLI fast preset.

OpenAI request options can be set globally:

```json
{
  "openai": {
    "serviceTier": "fast",
    "thinking": "medium",
    "textVerbosity": "low"
  }
}
```

Or per preset:

```json
{
  "models": {
    "fast-mini": {
      "id": "openai/gpt-5.4-mini",
      "serviceTier": "fast",
      "thinking": "low"
    }
  }
}
```

`thinking` is an alias for `reasoningEffort`. Supported values: `none`, `low`, `medium`, `high`, `xhigh`, `max`; shorthand aliases include `off`, `min` (low), `mid`, `med`, `x-high`, and `extra-high`.

All built-in GPT-6 models support `max`. All Astra models (including `openai/gpt-6.3-astra`), GPT-6.1 Sol, and GPT-6.2 Sol reject `none`. These limits apply to global defaults and presets as well as CLI flags.

`serviceTier: "fast"` is the summarize/Codex-facing spelling. Direct OpenAI requests map it to `service_tier="priority"`. CLI `--service-tier default` clears a configured tier for one run.

Use a preset as your default `model`:

```json
{
  "model": "small"
}
```

Notes:

- For presets, `"mode": "auto"` is optional when `"rules"` is present.

For auto selection with rules:

```json
{
  "model": {
    "mode": "auto",
    "rules": [
      {
        "when": ["video"],
        "candidates": ["google/gemini-3-flash"]
      },
      {
        "when": ["website", "youtube"],
        "bands": [
          {
            "token": { "max": 8000 },
            "candidates": ["openai/gpt-6-luna"]
          },
          {
            "candidates": ["xai/grok-4-fast-non-reasoning"]
          }
        ]
      },
      {
        "candidates": ["openai/gpt-6-luna", "openrouter/openai/gpt-6-luna"]
      }
    ]
  },
  "media": {
    "videoMode": "auto",
    "embeddedVideo": "auto"
  }
}
```

`media.embeddedVideo` accepts `"auto"`, `"off"`, `"prefer"`, or `"both"`. Automatic mode uses only high-confidence primary YouTube embeds and free captions, combining the transcript with substantial article text.

Notes:

- Parsed leniently (JSON5), but **comments are not allowed**.
- Unknown keys are ignored.
- `model.rules` is optional. If omitted, built-in defaults apply.
- `model.rules[].when` (optional) must be an array (e.g. `["video","youtube"]`).
- `model.rules[]` must use either `candidates` or `bands`.

## Output language

Set a default output language for summaries:

```json
{
  "output": { "language": "auto" }
}
```

Examples:

- `"auto"` (default): match the source language.
- `"en"`, `"de"`: common shorthands.
- `"english"`, `"german"`: common names.
- `"en-US"`, `"pt-BR"`: BCP-47-ish tags.

## CLI config

```json
{
  "cli": {
    "enabled": ["gemini", "agent", "openclaw", "opencode", "copilot", "agy", "pi", "devin", "grok"],
    "autoFallback": {
      "enabled": true,
      "onlyWhenNoApiKeys": true,
      "order": ["claude", "gemini", "codex", "agent", "openclaw", "opencode", "copilot"]
    },
    "codex": {},
    "claude": { "binary": "/usr/local/bin/claude", "extraArgs": ["--verbose"] },
    "agent": { "binary": "/usr/local/bin/agent", "model": "gpt-5.2" },
    "openclaw": { "binary": "/usr/local/bin/openclaw", "model": "main" },
    "opencode": { "binary": "/usr/local/bin/opencode" },
    "copilot": { "binary": "/usr/local/bin/copilot" },
    "agy": { "binary": "/usr/local/bin/agy", "model": "gemini-3.8-flash-high" },
    "pi": { "binary": "/usr/local/bin/pi" },
    "devin": { "binary": "/usr/local/bin/devin" },
    "grok": { "binary": "/usr/local/bin/grok", "model": "grok-4.6" }
  }
}
```

Notes:

- `cli.enabled` is an allowlist (and order) for auto + explicit CLI model ids.
- `cli.autoFallback` controls implicit-auto CLI fallback when `cli.enabled` is not set.
- Default auto fallback order: `claude, gemini, codex, agent, openclaw, opencode, copilot`.
- Antigravity, pi, devin, and Grok are opt-in unless added to `cli.autoFallback.order`.
- Auto fallback stores the last successful provider in `~/.summarize/cli-state.json` and prioritizes it on the next run.
- `cli.<provider>.binary` overrides CLI binary discovery.
- `cli.<provider>.extraArgs` appends extra CLI args.
- Antigravity CLI uses the active agy session model by default and accepts configured (`cli.agy.model`) or per-call (`cli/agy/<model>`) models; run `agy models` to list valid model slugs.
- Upgrade note: `cli.agy.model` was previously ignored and now selects the model. Remove it to retain the session default. Use agy 1.1.5 or newer; invalid settings are rejected and unknown models fail instead of silently using another model. See [CLI models](cli.md) for precedence and auto fallback behavior.
- pi CLI runs `pi --print --mode json`, passes extracted content over stdin, and accepts configured or per-call models; use `PI_PATH` to override binary.
- Grok CLI runs `grok --prompt-file <file> --output-format json` in a tool-restricted sandbox for text summaries, accepts configured or per-call models, and reports token usage and cost; use `GROK_PATH` to override binary. Requires `grok login` or `XAI_API_KEY`; run `grok models` to list valid model ids.
- Grok text summaries require isolation. Remove `cli.grok.isolated: false` if configured. See the [CLI guide](cli.md#config) for the allowed arguments and working directory requirements.
- `cli.codex.isolated` defaults to `true` for normal summaries, adding Codex ephemeral/no-user-config/no-rules flags, a temporary cwd, and a sanitized temporary `CODEX_HOME` that carries auth only. Set it to `false` only when local Codex config/rules are intentional.
- Devin CLI runs `devin --print --prompt-file <file> --export <atif>`, and accepts configured or per-call models; use `DEVIN_PATH` to override binary. `cli.devin.isolated` defaults to `true` for normal summaries: a temporary cwd plus fabricated `XDG_CONFIG_HOME`/`XDG_DATA_HOME` carrying only `credentials.toml` and a merged `config.json` (tools denied, plugins/subagents/hooks disabled, other-agent rule imports suppressed). Usage is read from the ATIF export (no USD cost). Set it to `false` only when local Devin config/sessions are intentional.
- In `cli.devin.extraArgs`, supported overrides replace managed defaults because Devin rejects duplicate flags. `--export` is reserved and rejected in every form: Summarize owns a private result file per run so overlapping summaries cannot share output. `--prompt-file` replaces the generated prompt entirely, and `--config` is rejected while `isolated` is on because it would replace the hardened config. See the [CLI guide](cli.md) for workspace trust and temporary-directory requirements.

## OpenAI config

```json
{
  "openai": {
    "baseUrl": "https://my-openai-proxy.example.com/v1",
    "useChatCompletions": true,
    "whisperUsdPerMinute": 0.006
  }
}
```

Notes:

- `openai.baseUrl` overrides the OpenAI-compatible API endpoint. Use this for proxies, gateways, or OpenAI-compatible APIs. Env `OPENAI_BASE_URL` takes precedence.
- `openai.whisperUsdPerMinute` overrides the transcription cost estimate. [OpenAI pricing](https://developers.openai.com/api/docs/models/gpt-transcribe) defaults to $0.0045 per minute for `gpt-transcribe`. Compatible `whisper-1` endpoints retain the $0.006 estimate. See [transcription endpoint selection](media.md#openai-transcription).

## Provider base URLs

Override API endpoints for any provider to use proxies, gateways, or compatible APIs:

```json
{
  "openai": { "baseUrl": "https://my-openai-proxy.example.com/v1" },
  "nvidia": { "baseUrl": "https://integrate.api.nvidia.com/v1" },
  "anthropic": { "baseUrl": "https://my-anthropic-proxy.example.com" },
  "google": { "baseUrl": "https://my-google-proxy.example.com" },
  "xai": { "baseUrl": "https://my-xai-proxy.example.com" },
  "zai": { "baseUrl": "https://api.zhipuai.cn/paas/v4" },
  "minimax": { "baseUrl": "https://api.minimax.io/v1" },
  "ollama": { "baseUrl": "http://localhost:11434/v1" }
}
```

Or via environment variables (which take precedence over config):

| Provider  | Environment Variable(s)                      |
| --------- | -------------------------------------------- |
| OpenAI    | `OPENAI_BASE_URL`                            |
| NVIDIA    | `NVIDIA_BASE_URL`                            |
| Anthropic | `ANTHROPIC_BASE_URL`                         |
| Google    | `GOOGLE_BASE_URL` (alias: `GEMINI_BASE_URL`) |
| xAI       | `XAI_BASE_URL`                               |
| Z.AI      | `Z_AI_BASE_URL` (alias: `ZAI_BASE_URL`)      |
| MiniMax   | `MINIMAX_BASE_URL`                           |
| Ollama    | `OLLAMA_BASE_URL`                            |
