# @steipete/summarize-core

Core library for Summarize (content extraction + prompt builders).

- CLI package: `@steipete/summarize`
- Recommended imports (library use): `@steipete/summarize-core/content`, `@steipete/summarize-core/prompts`

The content entry point also exports DNS-pinned network helpers. `fetchWithDnsPinnedAddresses` accepts addresses attached with `attachDnsPinnedAddresses`; callers must validate those addresses first or use `createNetworkGuardedFetch` for validation. The transport honors cancellation from either a `Request` or its init options, returns null bodies for HEAD and HTTP 204/205/304, and rejects invalid HTTP responses through its promise.

The network guard revalidates every followed redirect and cancels discarded redirect bodies. Same-origin redirects retain request options and credentials; origin changes strip explicit authorization and cookie headers, including changes of scheme or port. Manual redirects remain available for the caller to consume.

Caption tracks, linked podcast feeds and media downloaded by the transcript providers use the network guard. For these requests, use native fetch or a custom transport that honors pinned addresses. Register such a transport with `markFetchAsDnsPinned` and use `readDnsPinnedAddresses` to obtain the validated addresses for each request. The original page request still uses the supplied fetch function.

The `@steipete/summarize-core/processes` entry point provides `signalTrackedProcess(child, signal)` for stopping one tracked command and its process tree, alongside `terminateTrackedProcesses(signal)` for all tracked commands. Use the per-command helper for deadlines so sibling work continues.

HTML-to-Markdown converters may return `{ markdown, provider: "llm" | "markitdown" }` to preserve their provenance in `diagnostics.markdown.provider`. Existing converters that return a string remain supported and retain the `llm` label.

The core package bundles its HTML parser, patched domutils and Readability. The downloader enforces a request timeout and a 32 MiB limit per page or feed after decompression. Extraction has no separate length or node limit. Above 256 nested elements, including the added HTML root for fragments, extraction skips the DOM and Readability and returns visible text. DOM-based metadata, formatting and embedded media detection are unavailable on that path.

For HTML audio and video caption tracks, automatic extraction keeps a substantial article and adds a separate section for a substantial transcript. Set `mediaTranscript: "prefer"` to request the transcript, or use `embeddedVideo: "off" | "prefer" | "both"` to choose the article, transcript or both.
