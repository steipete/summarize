---
title: "Smoke test"
kicker: "project"
summary: "20-case smoke test plan for inputs and models."
read_when:
  - "When running smoke tests."
---

# Smoke Test Plan (20 combos)

Goal: exercise URL + file inputs, extraction + LLM summary paths, multiple models.

## Preconditions

- API keys set for at least: `OPENAI_API_KEY`, `GEMINI_API_KEY`.
- Optional: `FIRECRAWL_API_KEY` to test fallback (if available).

## Matrix (20 cases)

### Websites (LLM summary, 10)

1. Static HTML: `https://example.com` (`google/gemini-3-flash`)
2. Wikipedia article: `https://en.wikipedia.org/wiki/Swift_(programming_language)` (`openai/gpt-6.2-sol`)
3. MDN doc: `https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/200` (`google/gemini-3-flash`)
4. Reuters article: `https://www.reuters.com/world/` (`openai/gpt-6.2-sol`)
5. BBC article: `https://www.bbc.com/news` (`google/gemini-3-flash`)
6. GitHub README: `https://github.com/vitejs/vite` (`openai/gpt-6.2-sol`)
7. Substack post: pick any public post (`google/gemini-3-flash`)
8. Medium post: pick any public post (`openai/gpt-6.2-sol`)
9. JS-heavy page: `https://vercel.com` (`google/gemini-3-flash`)
10. 404 page: `https://example.com/does-not-exist` (`openai/gpt-6.2-sol`)

### YouTube (LLM summary, 2)

11. Captions available: pick a popular talk/interview (`google/gemini-3-flash`, `--youtube auto`)
12. No captions: pick a random channel upload w/o captions (`openai/gpt-6.2-sol`, `--youtube auto`)

### Remote files (LLM summary, 4)

13. PDF URL: any public PDF report (`google/gemini-3-flash`)
14. PNG URL: `https://upload.wikimedia.org/wikipedia/commons/7/70/Example.png` (`openai/gpt-6.2-sol`)
15. MP3 URL: any public MP3 sample (`google/gemini-3-flash`)
16. CSV URL: any public CSV sample (`openai/gpt-6.2-sol`)

### Local files (LLM summary, 4)

17. `tests/fixtures/sample.txt` (create if missing) (`google/gemini-3-flash`)
18. `tests/fixtures/sample.md` (create if missing) (`openai/gpt-6.2-sol`)
19. `tests/fixtures/sample.json` (create if missing) (`google/gemini-3-flash`)
20. `tests/fixtures/sample.png` (create if missing; use a real PNG, not 1x1) (`openai/gpt-6.2-sol`)

## Commands

Run `pnpm build` from the repository root. Use the checkout's CLI with the input and full model ID for each row. Force summarization for short samples when testing the model path.

```bash
node dist/cli.js "https://example.com" --model google/gemini-3-flash --length short --force-summary
node dist/cli.js "https://youtu.be/I845O57ZSy4" --model openai/gpt-6.2-sol --youtube auto --force-summary
node dist/cli.js ./tests/fixtures/sample.txt --model google/gemini-3-flash --force-summary
```

## Capture

- Log: stdout + stderr, exit code, and timing line.
- Note extraction path (HTML vs Firecrawl vs YouTube transcript).
- File errors: media type rejection, size limits, token preflight.

## Bug bar

- Crash, hang or unexpected non-zero exit. A failed fetch on the 404 case should produce a clear error.
- Empty summary with non-empty input.
- Incorrect mode selection (e.g., YouTube treated as normal URL).
- Wrong fallback behavior or misleading error text.
