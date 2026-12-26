# Contributing to downloader-cli

Pull requests, bug reports, and small focused improvements are welcome.

## Setup

Requires Node.js 22+. No `npm install` step is needed because this repo has zero npm dependencies.

```sh
git clone https://github.com/lazyboy1234/downloader-cli.git
cd downloader-cli
npm test
```

## Guidelines

1. Keep `package.json` dependency-free (`node:*` built-ins only; optional external binaries are `aria2c` and `ffprobe`).
2. Keep `--json` stdout strictly valid single-value JSON and errors on stderr with exit code `1` (`2` for paused foreground jobs).
3. Add or update unit tests in `test/` for every behavior change and verify `npm test` passes cleanly.
4. Keep pull requests small and focused on one issue or feature. Check open issues labeled `good first issue` for ready-to-build tasks.
