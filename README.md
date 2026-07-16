# LLM Translate

Chrome extension that translates web pages in place using a local, OpenAI-compatible LLM (e.g. Ollama). Point it at a model on your own machine and page text never leaves your computer.

Built with [WXT](https://wxt.dev) + TypeScript.

## Features

- Full-page in-place translation (viewport-first, progressive) with one-click revert
- Selection popup — translate just the text you highlight
- Per-site auto-translate
- Editable prompt template
- Any OpenAI-compatible endpoint, optional API key, live model picker

## Setup

```bash
pnpm install
pnpm dev            # dev browser with HMR
pnpm build          # production build → output/
```

Load unpacked from `output/` via `chrome://extensions`.

## Configure

Open the extension options and set your endpoint (default `http://localhost:11434`), pick a model, and choose a target language. Recommended model: **Hy-MT2-1.8B**.

## Scripts

| Command | Purpose |
|---|---|
| `pnpm dev` | Dev server (HMR) |
| `pnpm build` | Production build → `output/` |
| `pnpm test` | Unit tests (Vitest) |
| `pnpm test:e2e` | Playwright E2E |
| `pnpm compile` | Type-check |
