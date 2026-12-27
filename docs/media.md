---
title: "Media + podcasts"
kicker: "modes"
summary: "Embedded media detection + transcript-first pipeline."
read_when:
  - "When changing media detection, embedded captions, or video-mode behavior."
---

# Media detection + transcript-first

## Detection (HTML)

- Embedded video/audio: `<video>` / `<audio>` tags, `og:video` / `og:audio`, iframe embeds (YouTube/Vimeo/Twitch/Wistia, Spotify/SoundCloud/Podcasts).
- Captions: `<track kind="captions|subtitles" src=...>`.

## Transcript resolution order

1. Embedded captions (VTT/JSON) when available. [Website mode](website.md) describes when the article, captions or both appear in the result.
2. yt-dlp download + transcription (Groq first; then ONNX/local whisper.cpp; then AssemblyAI/Gemini/OpenAI/FAL/Deepgram fallback).
3. YouTube only: Android VR direct audio + the same transcription chain when yt-dlp is missing or fails.

## CLI behavior

- For a page or feed on a private IP address, localhost or a `.local` host, linked captions, feeds and media can use that same origin. The scheme, host and port must match the URL you supplied. Other destinations must be public. Summarize checks every redirect against the original input.
- Summarize downloads embedded media files without yt-dlp, using the podcast downloader and its size limit. Audio conversion and duration checks accept self-contained audio and video files, including MP3, MP4, WebM, WAV, Ogg and FLAC. For playlists, supply a supported media URL directly to use yt-dlp.
- With `--video-mode transcript`, a player without a file address can still use yt-dlp on the page URL you supplied. External downloaders manage their own network connections.
- RSS and Atom feed URLs use the podcast/content pipeline rather than raw XML file handling. Published feed transcripts take precedence over media transcription; ordinary XML documents remain file inputs.
- Apple Podcasts episode links select the requested track. Only show links select the newest episode. If Apple’s latest 200 results omit the requested track, Summarize stops instead of using a different episode.
- Summarize matches Apple’s episode GUID to one RSS item. Surrounding whitespace is ignored. Case and internal whitespace matter. A missing GUID allows a title match only when the title is unique in both sources and the available identifiers agree. Conflicting or repeated GUIDs and ambiguous titles fall back to the selected track’s audio.
- The first lookup after upgrading refreshes older Apple RSS transcripts and explicit episode audio transcripts without a recorded match. If the publisher no longer serves the transcript, extraction may require transcribing the selected audio again.
- Podcast episode title matching preserves non-Latin letters and combining marks while ignoring case, punctuation, and Latin accents. Explicit titles without letters or numbers do not select an arbitrary RSS episode; feed requests without an episode title still use the first available transcript.
- `--video-mode transcript` prefers transcript-first media handling even when a page has text.
- Direct media URLs (mp4/webm/m4a/etc) skip HTML and transcribe. Unknown codec metadata is allowed as a final download fallback; formats explicitly marked as having no audio are excluded.
- Local audio/video files are routed through the same transcript-first pipeline.
- `--diarize [auto|elevenlabs]` uses ElevenLabs Scribe v2 for speaker labels on local files and direct media URLs. Set `ELEVENLABS_API_KEY`. Speaker naming uses the same anchors, profiles and remembered mappings as YouTube. Local files need no `yt-dlp`. FFmpeg extracts mono 16 kHz MP3 from local video when available.
- YouTube diarization selects audio-only media. Combined `--slides --diarize` downloads separate video-only and audio-only streams in one yt-dlp run, then shares the video with slide extraction.
- YouTube still uses the YouTube transcript pipeline (captions → yt-dlp → Android VR direct audio fallback).
- X/Twitter status URLs with detected video auto-switch to transcript-first (yt-dlp), even in auto mode.
- X broadcasts (`/i/broadcasts/...`) are treated as media-only and go transcript-first by default.
- Loom share/embed recording URLs use the generic yt-dlp + transcription path. Explicit `--video-mode transcript` requests never fall back to Loom landing-page text; guarded daemon flows enable the external downloader only for strict Loom recording URLs in this explicit mode.
- Local media files are capped at 2 GB. Remote podcast/media transcription downloads are capped at 512 MB by default and fail closed with `Remote media too large` even when the server omits or under-reports `Content-Length`; other remote media URLs are best-effort via yt-dlp.
- Operators who accept the disk/DoS tradeoff for larger remote podcast/media files can opt in with `SUMMARIZE_REMOTE_MEDIA_MAX_BYTES=<positive integer byte limit>`. The override must be a finite positive integer byte count; fractional, sub-byte, or otherwise invalid values are ignored and the default 512 MB cap remains in effect.
- Remote transcription providers: `ASSEMBLYAI_API_KEY`, `GEMINI_API_KEY` / `GOOGLE_GENERATIVE_AI_API_KEY` / `GOOGLE_API_KEY`, `OPENAI_API_KEY`, `FAL_KEY`, `DEEPGRAM_API_KEY` (plus `GROQ_API_KEY` before local/remote fallback). Gemini defaults to `gemini-2.5-flash`; override with `SUMMARIZE_GEMINI_TRANSCRIPTION_MODEL`. Deepgram defaults to `nova-3`; override with `SUMMARIZE_DEEPGRAM_TRANSCRIPTION_MODEL`.
- Gemini uses the Files API automatically for larger uploads.
- FAL uploads and each AssemblyAI upload/submission have a ten-minute deadline that also covers reading response bodies. Their existing ten-minute processing allowance starts after upload (FAL) or submission (AssemblyAI), so uploading does not shorten transcription time.

## Download timeouts

Browser media and direct YouTube audio downloads stop after two minutes without headers or new bytes. This applies to both full and partial responses. The browser still limits full media responses to 128 MiB. Range requests can read parts of larger videos.

Podcast, embedded media and ONNX model downloads allow ten minutes of inactivity. For remote attachments and slide videos, `--timeout` sets the inactivity limit. These downloads can run longer while data keeps arriving.

## Local transcription

ONNX and `whisper.cpp` can process an entire recording in one run. A command may
stay quiet until it finishes, so there is no default time limit on local inference.
`--timeout` continues to apply to content fetching and LLM requests.

If your transcriber reports progress, you can set
`SUMMARIZE_LOCAL_TRANSCRIPTION_IDLE_TIMEOUT_MS=1800000` to stop it and its child
processes after 30 minutes without output. Choose an interval longer than the
longest expected pause, including model startup. ONNX output on stdout or stderr
and `whisper.cpp` progress on stderr restart the timer. Leave the variable unset
for a command that only prints a final transcript. Use a positive whole number
of milliseconds up to 2147483647. Invalid values leave the limit disabled.

On macOS and Linux, keep any wrapper and its workers in the same process
group. A wrapper that starts a separate session must wait for its workers
and manage their shutdown itself. Summarize can only signal its own group.

On Windows, local transcription uses Windows PowerShell and a Job Object to
keep track of workers after a launcher exits. Include PowerShell startup time
when choosing the interval. Managed Windows hosts that restrict PowerShell
to Constrained Language mode can run local transcription with the idle limit
unset. If PowerShell cannot start, untimed commands launch directly as before.

## OpenAI transcription

OpenAI uses [`gpt-transcribe`](https://developers.openai.com/api/docs/guides/speech-to-text)
for completed recordings. The API returns plain text and detected languages. Summarize
uses the text and leaves input language detection automatic. `--language` controls summary
output. This transcription path produces no speaker labels or timestamp segments.
Existing timed captions and ElevenLabs speaker segments still work with `--timestamps`.

Each upload is limited to 25 MB. Larger inputs are split into ten-minute MP3 chunks
with FFmpeg. If splitting is unavailable, Summarize keeps oversized files on disk for
configured FAL or Deepgram fallbacks, or reports an error. Podcast enclosures use a bounded temporary
file so the actual recording size determines whether splitting is needed. Silent chunks are skipped. A recording with no
speech produces an empty-transcript error.

Use `OPENAI_WHISPER_BASE_URL` to select a separate compatible transcription endpoint.
It takes precedence over `OPENAI_BASE_URL`. Compatible audio endpoints keep `whisper-1`.
A general OpenRouter URL continues to use OpenAI for transcription. The text gateway
setting `openai.baseUrl` alone leaves the audio destination unchanged.

## Bilibili CLI transcripts

Use explicit transcript mode for standard Bilibili BV video URLs.

```sh
summarize "https://www.bilibili.com/video/BV1js411R7qA/" --video-mode transcript
summarize "https://www.bilibili.com/video/BV1js411R7qA/?p=2" --video-mode transcript --extract --timestamps
```

Language-prefixed video URLs such as `/en/video/`, `/zh-Hans/video/`, and `/zh-Hant/video/` are normalized to the recording URL. Use a single positive integer for `p` to select a part. Invalid or duplicate values produce an error. This path excludes playlists, short links, and livestreams.

This path downloads audio with `yt-dlp` and uses the configured transcription provider. The minimum tested `yt-dlp` version is **2026.12.12**. You also need `ffmpeg` and a local or cloud transcriber. `YT_DLP_PATH` can select a user-managed downloader. Bilibili downloads use 1 MiB HTTP chunks to handle media CDNs that reject non-ranged requests with HTTP 567.

Cookie access is optional. Public videos may work anonymously. When a session is required, explicitly set `SUMMARIZE_YT_DLP_COOKIES_FROM_BROWSER=chrome` or a yt-dlp browser/profile selector such as `chrome:Profile 1`. `YT_DLP_COOKIES_FROM_BROWSER` is also accepted. No browser is selected automatically.

If the download or transcription fails, explicit transcript mode reports an error without falling back to the page description. Auto mode retains page extraction. This CLI path does not add browser-only subtitle retrieval or enable external downloaders in guarded daemon requests.

If you see `Unable to extract initial state`, upgrade `yt-dlp`. Stock 2026.10.21 failed on the tested videos.

## Shared helpers

- Transcription normalizes file and byte inputs into one run with shared settings and accumulated notes. Local and remote providers share dispatch and result handling; native-file providers keep lazy file access. Groq/OpenAI share decode retries, while upload limits, chunking, and preservation of full input for later providers remain explicit source-specific policies.
- Direct media classification lives in `packages/core/src/content/direct-media.ts`.
- Local path/`file://` normalization + mtime lookup lives in `packages/core/src/content/local-file.ts`.
- Slides, URL extraction, and transcription should reuse those helpers instead of re-parsing extensions separately.

## Chrome extension behavior

- When media is detected on a page, the Summarize button gains a dropdown caret (Page/Video or Page/Audio).
- The panel keeps readable page text for articles containing clips. It uses caption cues already loaded by the browser and adds substantial, distinct transcripts to articles. It infers media mode for media pages and short descriptions. Selecting Page keeps the page text.
- In daemon mode the panel can check an unloaded caption track through URL extraction. It keeps the browser article if the check fails or returns only a clip.
- Selecting Video/Audio forces URL mode + transcript-first extraction for that run only.
- Selection is not stored.
- Chrome Browser mode transcribes fetchable direct and embedded media in bounded MediaBunny/WebCodecs chunks with browser-cached multilingual Whisper Tiny. YouTube prefers active-player/watch-page direct audio, then Android VR, buffered direct audio, and captured SABR.
- Browser slide extraction uses ranged MediaBunny URL reads instead of buffering the complete video. The Whisper runtime is disposed after an idle period while the downloaded model remains in browser cache.
- Browser media supports MP4 files carrying Annex B AVC/HEVC. WebCodecs requires a secure browser context; unavailable-codec errors identify insecure contexts when applicable.

## Known limits

- No auth/cookie handling for embedded media; login-gated assets will fail.
- Captions are best-effort; if captions are missing or unreadable, we fall back to transcription.
