# AI Context Meter

Chrome extension that estimates token usage and remaining context window for ChatGPT conversations.

## Features

- Floating widget in the bottom-right corner (Cursor-inspired dark UI)
- Estimated tokens used via `js-tiktoken` (cl100k_base)
- Model detection from ChatGPT UI with context window lookup
- Usage warnings: green (0–70%), yellow (70–90%), red (90%+)
- Expand/collapse for detailed stats and progress bar
- All processing runs locally — no backend

## Development

```bash
npm install
npm run build
```

For watch mode during development:

```bash
npm run dev
```

## Load in Chrome

1. Run `npm run build`
2. Open `chrome://extensions`
3. Enable **Developer mode**
4. Click **Load unpacked**
5. Select the `dist` folder
6. Open [chatgpt.com](https://chatgpt.com) and start a conversation

## Project Structure

```
src/
├── content/     DOM scraping, observer, widget injection
├── token/       Token counting and model registry
├── ui/          React widget component
└── shared/      Shared types
```

## Notes

- Token counts are **estimates** — they won't match OpenAI's internal counts exactly
- ChatGPT's DOM changes over time; the scraper uses multiple fallback selectors
- Unknown models default to a 128k context window
# TokenTrack
