---
name: downloader-cli
description: Search ranked media results, download resumable HTTP URLs or magnets in foreground/background, pause/resume jobs, and inspect downloaded video/audio streams as JSON using downloader-cli.
---

# downloader-cli

Zero-dependency Node.js 22+ CLI for agent-safe media fetching, resumable downloads, and `ffprobe` stream inspection.

## Install

```sh
npm install -g https://github.com/lazyboy1234/downloader-cli/archive/refs/tags/v1.0.0.tar.gz
downloader-cli doctor --json
```

## Rules for Agents

1. Always pass `--json` so stdout emits one parseable JSON value and stderr emits `{"error": "..."}` on exit code `1`.
2. Check exit code `2` on foreground downloads — it means the transfer paused cleanly and returned its resumable job record on stdout.
3. For reproducible selection, run `search ... --json`, capture the stable 40-char `hash`, and pass that `hash` to `download`.
4. Use `--dry-run --json` first to verify rank, size, quality, and target directory before downloading.
5. Set `DOWNLOADER_HOME` to an isolated directory when running concurrent agent sessions.

## Core Commands

```sh
# Check environment (Node, aria2c, ffprobe)
downloader-cli doctor --json

# Search and pick stably by hash
results=$(downloader-cli search "Night of the Living Dead" -y 1968 -q 1080p --json)
hash=$(printf '%s' "$results" | jq -er '.[0].hash')
downloader-cli download "$hash" --dir ./media --json

# Direct resumable HTTP download in background
downloader-cli download "https://example.org/file.mp4" --dir ./media --background --json
downloader-cli status JOB_ID --json
downloader-cli pause JOB_ID --json
downloader-cli resume JOB_ID --background --json

# Inspect codecs, duration, dimensions, and audio streams
downloader-cli inspect ./media/file.mp4 --json
```
