---
title: "OpenAI"
kicker: "models"
summary: "OpenAI model usage and flags."
read_when:
  - "When changing OpenAI integration."
---

# OpenAI models

Use OpenAI directly by choosing an `openai/...` model id.

For the full model/provider matrix, see `docs/llm.md`.

## Current models

Choose [GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra) explicitly for complex summaries. Existing `openai/gpt-6.2-astra` and `openai/gpt-6-astra` pins keep their original targets. Auto summaries and direct browser requests use `openai/gpt-6-luna` for the OpenAI budget slot; `fast` and `gpt-fast` use `openai/gpt-6.2-sol` with medium reasoning and the fast service tier.

```sh
summarize URL --model openai/gpt-6-luna --thinking low
summarize URL --model openai/gpt-6.1-terra --thinking medium
summarize URL --model openai/gpt-6.2-sol --thinking medium --fast
summarize URL --model openai/gpt-6.3-astra --thinking max
```

Summarize supports text and images with all four examples. Each model supports 1,050,000 context tokens, at most 922,000 input tokens, and 128,000 output tokens. Standard input/output prices per million tokens are $0.10/$0.50 (Luna), $1/$5 (Terra), $2/$10 (Sol), and $8/$40 (Astra). Cached input for GPT-6.3 Astra costs $0.40 per million tokens. Cost estimates exclude caching, service-tier adjustments, and long-context premiums. See [OpenAI pricing](https://developers.openai.com/api/docs/pricing).

All cataloged GPT-6 models support `low`, `medium`, `high`, `xhigh`, and `max`. Luna, GPT-6 Sol, and GPT-6.1 Terra also support `none`. Astra, GPT-6.1 Sol, and both GPT-6.2 models require reasoning; unsupported `none` fails locally before a request. Summarize omits sampling controls when reasoning is enabled.

Direct OpenAI requests use Responses, including browser tool calls. `OPENAI_USE_CHAT_COMPLETIONS=1` still selects Chat Completions for CLI text/image summaries. Older served models, including GPT-6 and GPT-6.1 Sol, remain selectable. GPT-5, mini, nano, pro, o3, and o3-pro retire December 11, 2026; GPT-4o and GPT-4.1 families retire January 14, 2027. Explicit settings are not silently rewritten. See the official [catalog](https://developers.openai.com/api/docs/models) and [deprecations](https://developers.openai.com/api/docs/deprecations).

## Fast mode

GPT-6.3 Astra supports Fast (priority) via `--fast` or `openai/gpt-6.3-astra-fast`. It does not support Flex, Ultrafast, or Pro mode. `--thinking max` is a reasoning effort, not Pro mode.

Fast mode is a service tier. `--fast` and `--service-tier fast` request it on the selected model. The `fast` / `gpt-fast` presets select GPT-6.2 Sol; the explicit `codex-fast` preset uses the installed Codex CLI's supported default. A `-fast` suffix on cataloged GPT-6 IDs or older GPT-5.4/5.5 IDs selects the original model and fast tier, so existing explicit aliases retain their targets.

## Env

- `OPENAI_API_KEY` (required for `openai/...` models)
- `OPENAI_USE_CHAT_COMPLETIONS` (optional; force chat completions)

## Flags

- `--model openai/<model>`
- `--fast`
- `--service-tier default|fast|priority|flex`
- `--thinking none|low|medium|high|xhigh|max`
- `--length short|medium|long|xl|xxl|<chars>`
  - This is _soft guidance_ to the model (no hard truncation).
- `--max-output-tokens <count>`
  - Hard cap for output tokens (optional).
- `--json` (includes prompt + summary in one JSON object)

## Config

```json
{
  "openai": {
    "serviceTier": "fast",
    "thinking": "medium"
  }
}
```

`openai.reasoningEffort` is the long-form alias for `openai.thinking`. Model presets can also set `serviceTier`, `thinking` / `reasoningEffort`, and `textVerbosity`.

Use `"serviceTier": "fast"` in summarize config and model presets. OpenAI API requests map that to `service_tier="priority"`; `"flex"` and explicit `"priority"` pass through as-is. Use `--service-tier default` to clear a configured tier for one run.

## PDF inputs

- When a PDF is provided and `--preprocess auto` is used, summarize sends the PDF as a file input via the OpenAI Responses API.
- Document streaming is disabled for file inputs; non-streaming calls are used instead.
