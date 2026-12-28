---
title: "LLM overview"
kicker: "models"
summary: "LLM usage, env vars, flags, and prompt rules."
read_when:
  - "When changing model selection or prompt formatting."
---

# LLM / summarization mode

By default `summarize` will call an LLM using **direct provider API keys**. When CLI tools are
installed, auto mode can use local CLI models via `cli.enabled` or implicit auto CLI fallback
(`cli.autoFallback`; see `docs/cli.md`).

## Defaults

- OpenAI-compatible transports share HTTP submission, completion validation, and streaming usage settlement. Responses and Chat Completions keep distinct payload/event adapters; PDF documents retain the `api.openai.com` restriction and their separate header policy.
- Default model: `auto`
- Override with `SUMMARIZE_MODEL`, config file (`model`), or `--model`.

Anthropic defaults to Claude Sonnet 5.6 for automatic selection, Markdown conversion and Direct mode. Use `--model claude` or `--model sonnet` for Sonnet 5.6 and `--model opus` for Opus 5.6. Your own named presets take precedence. For OpenRouter use dotted IDs such as `openrouter/anthropic/claude-sonnet-5.6`.

Both 5.6 models use adaptive thinking, default to medium effort and reject `--thinking none`. Use `--thinking low` for less reasoning. Summarize omits sampling controls. Pinned `anthropic/claude-sonnet-5-5` keeps `between_tools` when no effort is requested. Pinned `anthropic/claude-opus-5-5` and Fable 5.2 always use adaptive thinking. Haiku 5.5 can disable thinking.

[OpenRouter Chat Completions](https://openrouter.ai/docs/cookbook/evaluate-and-optimize/model-migrations/claude-5-5) uses adaptive thinking by default for Sonnet and Haiku 5.5. Sonnet 5.5 requires reasoning on this route. Use the native Anthropic API for `between_tools`.

These [Claude models](https://platform.claude.com/docs/en/models/overview) support 1M context, 128K output and low, medium, high, xhigh and max effort. [Prices](https://platform.claude.com/docs/en/about-claude/pricing) in USD per million tokens are shown below. Haiku counts cache reads and writes toward each prompt's threshold.

| Model                                  | Input | Output | Cache read |
| -------------------------------------- | ----: | -----: | ---------: |
| Fable 5.2                              |     8 |     40 |       0.20 |
| Opus 5.6 and 5.5                       |     4 |     20 |       0.20 |
| Sonnet 5.6 and 5.5                     |     2 |     10 |       0.10 |
| Haiku 5.5 through 100,000 input tokens |  0.10 |   0.50 |       0.01 |
| Haiku 5.5 above 100,000 input tokens   |  0.50 |   2.50 |       0.05 |

For regional Bedrock IDs on an Anthropic-compatible endpoint, estimates use the matching cached regional price or a 10% premium over global rates. GovCloud requires a matching cached price. Summarize leaves costs unknown for unprefixed Bedrock IDs such as `anthropic.claude-sonnet-5-5` because the same ID can carry different rates in different regions.

In Direct mode, bare aliases apply only when the public Anthropic API is the selected provider. Use `anthropic/sonnet` to select Anthropic explicitly. Custom Direct endpoints keep their deployment names.

The model picker omits retired Claude models, including Sonnet 4.5 (retired November 30, 2026). Older models still served by the provider remain selectable; explicit configs keep their original IDs. See [Claude deprecations](https://platform.claude.com/docs/en/about-claude/model-deprecations).

## Env

- `.env` (optional): when running the CLI, `summarize` also reads `.env` in the current working directory and merges it into the environment (real env vars win).
- `~/.summarize/config.json` `env` (optional): fallback env defaults when process env is missing/blank.
- `XAI_API_KEY` (required for `xai/...` models)
- `XAI_BASE_URL` (optional; override xAI API endpoint)
- `OPENAI_API_KEY` (required for `openai/...` models)
- `OPENAI_BASE_URL` (optional; OpenAI-compatible API endpoint, e.g. OpenRouter)
- `OPENAI_USE_CHAT_COMPLETIONS` (optional; force OpenAI chat completions)
- `NVIDIA_API_KEY` (required for `nvidia/...` models; alias: `NGC_API_KEY`)
- `NVIDIA_BASE_URL` (optional; override NVIDIA OpenAI-compatible API endpoint; default: `https://integrate.api.nvidia.com/v1`)
- `MINIMAX_API_KEY` (required for `minimax/...` models)
- `MINIMAX_BASE_URL` (optional; override MiniMax OpenAI-compatible API endpoint; default: `https://api.minimax.io/v1`)
- `OPENROUTER_API_KEY` (optional; required for `openrouter/...` models; also used when `OPENAI_BASE_URL` points to OpenRouter)
- `Z_AI_API_KEY` (required for `zai/...` models; supports `ZAI_API_KEY` alias)
- `Z_AI_BASE_URL` (optional; override default Z.AI base URL)
- `OLLAMA_BASE_URL` (optional; override default Ollama OpenAI-compatible base URL — default `http://localhost:11434/v1`. Set this to enable Ollama auto-discovery in the extension model picker.)
- `GEMINI_API_KEY` (required for `google/...` models; also accepts `GOOGLE_GENERATIVE_AI_API_KEY` / `GOOGLE_API_KEY`)
- `GOOGLE_BASE_URL` / `GEMINI_BASE_URL` (optional; override Google API endpoint)
- `ANTHROPIC_API_KEY` (required for `anthropic/...` models)
- `ANTHROPIC_BASE_URL` (optional; override Anthropic API endpoint)
- `SUMMARIZE_MODEL` (optional; overrides default model selection)
- `CLAUDE_PATH` / `CODEX_PATH` / `GEMINI_PATH` / `AGENT_PATH` / `OPENCLAW_PATH` / `OPENCODE_PATH` / `COPILOT_PATH` / `AGY_PATH` / `PI_PATH` / `DEVIN_PATH` / `GROK_PATH` (optional; override CLI binary paths)

## Flags

- `--model <model>`
  - Examples:
    - `cli/codex`
    - `openai/gpt-6.2-sol`
    - `openai/gpt-6.3-astra` (requires reasoning; see [OpenAI models](openai.md))
    - `codex-fast` (explicit Codex CLI GPT Fast preset)
    - `cli/claude/sonnet`
    - `cli/gemini/flash`
    - `cli/agent/auto`
    - `cli/openclaw/main`
    - `cli/opencode`
    - `cli/copilot`
    - `cli/agy` / `cli/agy/gemini-3.8-flash-high`
    - `cli/pi/openai/gpt-5.4`
    - `cli/devin/swe-2-max`
    - `cli/grok` / `cli/grok/grok-4.6`
    - `openai/gpt-5.4`
    - `openai/gpt-5.4-mini`
    - `openai/gpt-5.4-nano`
    - `google/gemini-3-flash`
    - `openai/gpt-6-luna`
    - `openai/gpt-6.1-terra`
    - `nvidia/z-ai/glm5`
    - `minimax/MiniMax-M3`
    - `zai/glm-4.7`
    - `ollama/qwen3:14b`
    - `ollama/llama3.1:8b`
    - `xai/grok-4-fast-non-reasoning`
    - `google/gemini-2.0-flash`
    - `anthropic/claude-sonnet-5-6`
    - `anthropic/claude-haiku-5-5`
    - `anthropic/claude-opus-5-6`
    - `anthropic/claude-fable-5-2`
    - `openrouter/meta-llama/llama-3.3-70b-instruct:free` (force OpenRouter)
- `--cli [provider]`
  - Examples: `--cli claude`, `--cli Gemini`, `--cli codex`, `--cli agent`, `--cli openclaw`, `--cli opencode`, `--cli copilot`, `--cli agy`, `--cli pi`, `--cli devin`, `--cli grok` (equivalent to `--model cli/<provider>`); `--cli` alone uses auto selection with CLI enabled.
- `--model auto`
  - See `docs/model-auto.md`
- `--model <preset>`
  - Uses a built-in or config-defined preset (see `docs/config.md` → “Presets”).
- `--prompt <text>` / `--prompt-file <path>`
  - Replaces the built-in summary instructions, including the default structure and formatting guidance.
  - Prompts are wrapped in `<instructions>`, `<context>`, `<content>` tags.
  - When `--length` is numeric, we add `Output is X characters.` When `--language` is explicitly set, we add `Output should be <language>.`
- `--no-cache`
  - Bypass summary cache reads and writes only (LLM output). Extract/transcript caches still apply.
- `--cache-stats`
  - Print cache stats and exit.
- `--clear-cache`
  - Delete the cache database and exit. Must be used alone.
- `--video-mode auto|transcript|understand`
  - Only relevant for video inputs / video-only pages.
- `--length short|medium|long|xl|xxl|<chars>`
  - This is _soft guidance_ to the model (no hard truncation).
  - Minimum numeric value: 10 chars.
  - Built-in default: `long`.
  - Config default: `output.length` in `~/.summarize/config.json`.
  - Output format is Markdown. Default URL summaries separate paragraphs, headings, and lists with blank lines; multi-point material uses descriptive headings or short bullets when they improve scanability.
- `--force-summary`
  - Require a summary even when extracted content is shorter than the requested length. Exit with an error if all model attempts fail or none is available.
- `--max-output-tokens <count>`
  - Hard cap for output tokens (optional).
  - With no explicit limit, Claude document requests and Direct summaries reserve an extra 16,384 tokens when using adaptive thinking. An explicit cap includes thinking tokens.
  - Minimum numeric value: 16.
  - Recommendation: prefer `--length` unless you need a hard cap (some providers count “reasoning” into the cap).
- `--thinking none|low|medium|high|xhigh|max`
  - Sets reasoning effort for supported OpenAI, Anthropic and OpenRouter models. The allowed effort levels depend on the selected model.
  - OpenRouter text requests omit the output cap unless `--max-output-tokens` is supplied, so reasoning tokens do not consume an implicit budget before the summary is written.
  - Short aliases: `off`, `min` (low), `mid` / `med`, `x-high`, `extra-high`.
- `--fast`
  - Shorthand for `--service-tier fast` on OpenAI models.
- `--service-tier default|fast|priority|flex`
  - OpenAI service tier override. `fast` is the summarize-facing alias for OpenAI `priority`; `default` sends no service tier.
- `--retries <count>`
  - LLM retry attempts after timeouts or transient API failures (default: 1).
- `--json` (includes prompt + summary in one JSON object)

## Prompt rules

- Default URL summaries lead with a concise overview and organize multi-point material by theme, chronology, or viewpoint. Short or simple sources stay compact instead of forcing headings or lists.
- Discussion and comment threads are synthesized around the main viewpoints, agreement, disagreement, evidence, and caveats rather than recapped comment by comment.
- Video and podcast summaries omit sponsor/ads/promotional segments; do not include them in the summary.
- Do not mention or acknowledge sponsors/ads, and do not say you skipped or ignored anything.
- If a standout line is present, include 1-2 short exact excerpts formatted as Markdown italics with single asterisks. Do not use quotation marks of any kind (straight or curly). If a title or excerpt would normally use quotes, remove them and optionally italicize the text instead. Apostrophes in contractions are OK. Never include ad/sponsor/boilerplate excerpts and do not mention them. Avoid sponsor/ad/promo language, brand names like Squarespace, or CTA phrases like discount code.
- Final check: remove sponsor/ad references or mentions of skipping/ignoring content. Remove any quotation marks. Ensure standout excerpts are italicized; otherwise omit them.
- Hard rules: never mention sponsor/ads; never output quotation marks of any kind (straight or curly), even for titles.

## Z.AI

Use `--model zai/<model>` (e.g. `zai/glm-4.7`). Defaults to Z.AI’s base URL and uses chat completions.

## MiniMax

Use `--model minimax/<model>` (e.g. `minimax/MiniMax-M3`). Requires `MINIMAX_API_KEY`. Defaults to
MiniMax’s OpenAI-compatible base URL (`https://api.minimax.io/v1`) and uses chat completions.
Override the endpoint with `MINIMAX_BASE_URL` or `minimax.baseUrl` in config (e.g. the China
endpoint). The model id is passed through verbatim, so use MiniMax’s exact casing (e.g. `MiniMax-M3`).
Reasoning is requested through MiniMax’s separated response fields and omitted from summary text.

## OpenAI-compatible gateways

Gateways that support OpenAI Chat Completions can use the OpenAI settings, with no dedicated provider. Point
`OPENAI_BASE_URL` (or `openai.baseUrl` in config) at the gateway and use the gateway's key as
`OPENAI_API_KEY`. For example, [Runcrate](https://www.runcrate.ai), an AI cloud with an
OpenAI-compatible API:

```bash
export OPENAI_BASE_URL=https://api.runcrate.ai/v1
export OPENAI_API_KEY="your-runcrate-api-key"
summarize https://example.com --model openai/meta-llama/Llama-3.3-70B-Instruct-Turbo
```

[Sidehop](https://sidehop.com) works the same way. It serves open models, including uncensored ones for
pages that other models decline to summarize:

```bash
export OPENAI_BASE_URL=https://api.sidehop.com/v1
export OPENAI_API_KEY="your-sidehop-api-key"
summarize https://example.com --model openai/deepseek-v4.1-flash-1214-uncensored
```

Custom hosts use chat completions by default. The model id after `openai/` is passed through
verbatim.

Local OpenAI-compatible servers work the same way. For example,
[Rapid-MLX](https://github.com/raullenchai/Rapid-MLX) serves MLX models on Apple Silicon at
`http://localhost:8000/v1`. By default it does not check the key, but `OPENAI_API_KEY` must still
be set:

```bash
rapid-mlx serve qwen3.5-4b-4bit --port 8000   # in another terminal
export OPENAI_BASE_URL=http://localhost:8000/v1
export OPENAI_API_KEY=not-needed
summarize https://example.com --model openai/default
```

`openai/default` uses the model the server has loaded. You can also pass a model id from
`GET /v1/models`, such as `openai/mlx-community/Qwen3.5-4B-MLX-4bit`.

## Ollama

Use `--model ollama/<model>` (e.g. `ollama/qwen3:14b`, `ollama/gemma3:12b`) to talk to a local
[Ollama](https://ollama.com) instance over its OpenAI-compatible endpoint. See `docs/ollama.md`
for full setup, model recommendations, and limitations.

## Input limits

- Text prompts are checked against the model’s max input tokens (LiteLLM catalog) using a GPT tokenizer.
- Text files over 10 MB are rejected before tokenization.

## PDF attachments

- For PDF inputs, `--preprocess auto` will send the PDF directly to Anthropic/OpenAI/Gemini when a fixed model supports documents; otherwise we fall back to markitdown.
- `--preprocess always` forces markitdown (no direct attachments).
- When markitdown returns only page headers for an image-only PDF, summarize can retry with OpenAI vision OCR if `OPENAI_API_KEY` is available. The OCR model defaults to `gpt-6-luna`; set `MARKITDOWN_OCR_MODEL` to override it, or `MARKITDOWN_OCR_DPI` to tune rendered page size. This sends rendered PDF pages to the OpenAI API and may incur per-page vision costs.
- Streaming is disabled for document attachments.
