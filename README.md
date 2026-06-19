# AI Context Meter

**A Chrome extension that shows a live context-window meter on ChatGPT, Claude, and Gemini.**

Never lose track of how much context you have left. AI Context Meter injects a compact floating widget into your AI chat tabs that displays estimated token usage, context remaining, message count, and per-media breakdowns — all processed locally with no backend.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-0.1.0-green.svg)](https://github.com/GiorgiBokuchava/TokenTrack/releases/latest)
[![Chrome Extension](https://img.shields.io/badge/Chrome-Extension-yellow.svg?logo=googlechrome)](https://github.com/GiorgiBokuchava/TokenTrack/releases/latest)

---

## Screenshots

<table>
  <tr>
    <td align="center"><strong>ChatGPT — expanded widget</strong></td>
    <td align="center"><strong>ChatGPT — dark mode (thinking model)</strong></td>
  </tr>
  <tr>
    <td><img src="src/screenshots/Screenshot%202026-06-19%20203721.png" alt="ChatGPT expanded widget" width="480"/></td>
    <td><img src="src/screenshots/Screenshot%202026-06-19%20204127.png" alt="ChatGPT dark mode" width="480"/></td>
  </tr>
  <tr>
    <td align="center"><strong>Gemini — expanded widget</strong></td>
    <td align="center"><strong>Claude — compact badge</strong></td>
  </tr>
  <tr>
    <td><img src="src/screenshots/Screenshot%202026-06-19%20204032.png" alt="Gemini expanded widget" width="480"/></td>
    <td><img src="src/screenshots/Screenshot%202026-06-19%20203804.png" alt="Claude compact badge" width="480"/></td>
  </tr>
</table>

---

## Features

- **Live token estimation** — counts tokens as you chat using `js-tiktoken` (cl100k_base)
- **Model detection** — reads the active model from the page and looks up its exact context window
- **Image & file tracking** — estimates token cost of attachments separately
- **Health indicator** — colour-coded status: green (0–70 %), yellow (70–90 %), red (90 %+)
- **Compact + expanded modes** — hover or click to see the full breakdown
- **Light / dark theme** — follows your OS preference or can be toggled manually
- **100 % local** — no data leaves your browser; no account required

---

## Supported Sites

| Site | URL |
|------|-----|
| ChatGPT | `chatgpt.com`, `chat.openai.com` |
| Claude | `claude.ai` |
| Gemini | `gemini.google.com` |

---

## Installation

### Option A — Install from release (recommended)

1. Download **`ai-context-meter-0.1.0.zip`** from the [latest release](https://github.com/GiorgiBokuchava/TokenTrack/releases/latest).
2. Unzip it anywhere on your machine.
3. Open Chrome and navigate to `chrome://extensions`.
4. Enable **Developer mode** (toggle in the top-right corner).
5. Click **Load unpacked** and select the unzipped folder.
6. Open [chatgpt.com](https://chatgpt.com), [claude.ai](https://claude.ai), or [gemini.google.com](https://gemini.google.com) — the widget appears automatically in the bottom-right corner.

### Option B — Build from source

**Prerequisites:** Node.js ≥ 18, npm

```bash
git clone https://github.com/GiorgiBokuchava/TokenTrack.git
cd TokenTrack
npm install
npm run build
```

Then follow steps 3–6 from Option A, selecting the generated `dist/` folder.

---

## Using the Widget

| Action | Result |
|--------|--------|
| Widget visible in bottom-right | Compact badge showing model name, tokens used, and usage % |
| Click the widget | Expands to show full stats (context left, full window, messages, text, images, files) |
| Click again / click outside | Collapses back to compact mode |
| ☀/🌙 icon | Toggle light / dark theme |
| ⚙ icon | Open settings (per-site on/off toggles) |

---

## Development

```bash
npm run dev    # watch mode — rebuilds on every save
npm run build  # production build → dist/
```

After each rebuild, go to `chrome://extensions` and click the **↺ refresh** button on the extension card.

### Project Structure

```
src/
├── assets/          Extension icons
├── content/         Content scripts per provider
│   ├── adapters/    Provider-specific conversation parsers
│   ├── gemini/      Gemini batch parser
│   ├── content.tsx          ChatGPT / Claude widget entry
│   ├── contentGemini.tsx    Gemini widget entry
│   ├── pageInterceptor.ts        Network interceptor (ChatGPT/Claude)
│   └── pageInterceptorGemini.ts  Network interceptor (Gemini)
├── popup/           Settings popup UI
├── shared/          Shared utilities and types
└── token/           Token counting pipeline and model registry
```

---

## Contributing

Pull requests are welcome. For large changes, please open an issue first to discuss what you'd like to change.

1. Fork the repo
2. Create a branch: `git checkout -b feat/my-feature`
3. Commit your changes following [Conventional Commits](https://www.conventionalcommits.org/)
4. Open a pull request

---

## License

[MIT](LICENSE) © 2026 GiorgiBokuchava
