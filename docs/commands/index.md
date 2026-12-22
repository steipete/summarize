---
title: Commands
permalink: /docs/commands/
kicker: reference
summary: "Every summarize subcommand and flag, with examples."
---

# Command reference

## Subcommands

- [`summarize`](summarize.md) — main command. Takes a URL, file, or stdin and produces a summary or extracted content.
- [`summarize status`](../cli.md#cli-discovery) — print the selected model, enabled providers, and runtime status.
- [`summarize slides`](slides.md) — extract scene-change keyframes from a YouTube URL, direct video URL, or local video file into PNGs (and optional OCR text). Standalone version of the `--slides` flag.
- [`summarize transcriber setup`](transcriber.md) checks Parakeet and Canary configuration and local model readiness.
- [`summarize daemon`](daemon.md) — manage the local HTTP daemon that the Chrome Side Panel talks to. Subcommands: `install`, `restart`, `status`, `uninstall`, `run`.
- [`summarize refresh-free`](refresh-free.md) — scan OpenRouter `:free` models, write working candidates to `~/.summarize/config.json`.
- `summarize help [topic]` — print help for the CLI or a subcommand (`slides`, `status`, `daemon`, `transcriber`, `refresh-free`).

## Output and flags

Results go to stdout. Progress, warnings and errors go to stderr. Use `summarize help <topic>` for a subcommand or `summarize --help` for the main command.

`--help` and `-h` anywhere before `--` print help and exit successfully, even after an option that expects a value. For example, `summarize daemon run --port --help` prints help for `daemon run`. Help works without reading `.env`, config files, prompts, or input.

Omit an option to use its default. Empty and whitespace-only arguments are errors. The optional values for `--cli`, `--diarize`, and `--slides` can still be omitted. A value passed as `--cli=provider` always selects a provider and requires a separate input. Use `--prompt=--help` for a literal option value starting with a dash, or `summarize --extract -- --help` for a file named `--help`. The single dash still selects stdin. Write `summarize --cli -- -` to read stdin after a bare optional flag.

| Flag                          | Where it works                                                                                   |
| ----------------------------- | ------------------------------------------------------------------------------------------------ |
| `--locale <locale>`           | Everywhere. Interface language: `auto` plus the shipped UI locales (`SUMMARIZE_LOCALE` too).     |
| `--help`, `-h`                | Everywhere (`summarize help <topic>` prints topic help).                                         |
| `-V`, `--version`             | `summarize`, `summarize slides`.                                                                 |
| `--json`                      | `summarize`, `summarize slides`, `summarize status`.                                             |
| `--no-color`                  | `summarize`, `summarize status`, `summarize refresh-free`, `summarize transcriber`.              |
| `--theme <name>`              | `summarize`, `summarize slides`, `summarize transcriber` (`SUMMARIZE_THEME` env var also works). |
| `--verbose` / `--debug`       | `summarize`, `summarize slides`, `summarize refresh-free`. `status` accepts `--verbose` only.    |
| `--metrics off\|on\|detailed` | `summarize` only.                                                                                |
| `--timeout <duration>`        | `summarize`, `summarize slides`.                                                                 |

## Exit codes

| Code  | Meaning                                    |
| ----- | ------------------------------------------ |
| `0`   | Success.                                   |
| `1`   | Usage, extraction, model or network error. |
| `129` | Hangup (SIGHUP) on macOS and Linux.        |
| `130` | Interrupted by SIGINT (Ctrl+C).            |
| `143` | Terminated by SIGTERM.                     |
