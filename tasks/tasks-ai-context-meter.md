# AI Context Meter — Implementation Tasks

## Goal

Evolve the ChatGPT MVP into a robust, locally-computed context meter that works across most major AI chat platforms (ChatGPT, Claude, Gemini, and others). All token accounting runs in-browser with no backend.

## Relevant Files

- `src/content/content.tsx` - Content script entry; mounts widget, orchestrates scrape → count → render loop.
- `src/content/observer.ts` - MutationObserver, URL change detection, debounced update scheduling.
- `src/content/scraper.ts` - DOM message extraction and basic model detection (to be split/refactored).
- `src/content/modelDetector.ts` - **New** — pluggable model detection strategies (DOM, network, cache).
- `src/content/pageInterceptor.ts` - MAIN-world fetch interceptor for `/backend-api` model limits and active model slug.
- `src/content/fileDetector.ts` - **New** — uploaded file chip/card detection in conversation DOM.
- `src/content/imageDetector.ts` - Image attachment detection and dimension extraction in conversation DOM.
- `src/token/tokenizer.ts` - Text token counting via js-tiktoken with basic cache.
- `src/token/modelRegistry.ts` - Model name normalization and context window lookup table.
- `src/token/tokenPipeline.ts` - Orchestrates text and image token sources into `TokenBreakdown`.
- `src/token/fileTokenizer.ts` - **New** — file content/size-based token estimation.
- `src/token/imageTokenizer.ts` - Tile-based image token estimation (85 + tiles × 170).
- `src/shared/types.ts` - Shared types for messages, stats, widget state, token sources.
- `src/ui/Widget.tsx` - Floating widget component (collapsed/expanded views).
- `src/ui/Widget.css` - Widget styles (dark, Cursor-inspired).
- `src/manifest.json` - Extension manifest (host permissions, content scripts).
- `README.md` - Project documentation (update in task 10.0).

### Notes

- Token counts are estimates — they will not match provider-internal counts exactly.
- Prefer page-context injection for network interception over `webRequest` where possible to avoid broad permissions.
- When adding a new AI chat provider, implement a site adapter under `src/content/adapters/` (create as part of pipeline refactor).
- Check off each sub-task (`- [ ]` → `- [x]`) immediately after completing it.

## Instructions for Completing Tasks

**IMPORTANT:** As you complete each task, check it off in this file by changing `- [ ]` to `- [x]`. Update after every sub-task, not only when an entire parent task is done.

## Tasks

- [x] 1.0 Implement robust model detection system
  - [x] 1.1 Extract model detection from `scraper.ts` into dedicated `modelDetector.ts` module
  - [x] 1.2 Implement pluggable detection strategy interface (network, DOM, cached, fallback)
  - [x] 1.3 Implement DOM-based model name parsing with regex patterns (`MODEL_TEXT_PATTERN`)
  - [x] 1.4 Add model selector/button scanning with multiple CSS selector fallbacks
  - [x] 1.5 Create model registry with context window metadata map (`modelRegistry.ts`)
  - [x] 1.6 Add model name normalization and prefix-matching for unknown variants
  - [x] 1.7 Implement detection priority chain: network result → DOM → last-known cache → "Unknown Model"
  - [x] 1.8 Emit model-change events so UI and token pipeline update when user switches models mid-chat
  - [x] 1.9 Add support for reasoning/thinking model variants (e.g., "GPT-5.5 Thinking", "o3")

- [x] 2.0 Implement network interception and model tracking
  - [x] 2.1 Create `pageInterceptor.ts` MAIN-world content script to hook `fetch` in page context
  - [x] 2.2 Identify ChatGPT API endpoints that carry model slugs (`/backend-api/models`, `/backend-api/conversation/init`, conversation UUID paths, `user_last_used_model_config`)
  - [x] 2.3 Parse model slug and `max_tokens` from response payloads (`default_model_slug`, models array, URL query/path)
  - [x] 2.4 Store latest detected model in shared in-memory state with timestamp
  - [x] 2.5 Wire network-detected model into `modelDetector.ts` as highest-priority source
  - [x] 2.6 Fall back to DOM detection when no network model has been observed for current chat
  - [x] 2.7 Inject interceptor via MV3 `world: "MAIN"` content script at `document_start`
  - [x] 2.8 Replace hardcoded context windows with live `/backend-api/models` limits (`updateLiveLimitsRegistry`); keep `FALLBACK_MODEL_CONTEXT_WINDOWS` only until first network sync

- [ ] 3.0 Improve conversation content extraction
  - [x] 3.1 Implement multi-strategy DOM scraping (author-role, conversation turns, article fallback)
  - [x] 3.2 Add content selectors for markdown/prose/whitespace-pre-wrap extraction
  - [x] 3.3 Deduplicate elements across overlapping selectors
  - [ ] 3.4 Assign stable message identity keys (hash of role + content prefix) for incremental updates
  - [ ] 3.5 Handle code blocks, tables, and lists without double-counting parent wrappers
  - [ ] 3.6 Detect and exclude UI chrome (buttons, toolbars, copy icons) from message text
  - [ ] 3.7 Handle in-progress streaming assistant messages (partial content updates)
  - [ ] 3.8 Extract visible system/developer context where exposed in DOM

- [ ] 4.0 Add uploaded file token accounting
  - [ ] 4.1 Define `FileAttachment` type in `shared/types.ts` (name, mimeType, sizeBytes, contentSnippet)
  - [ ] 4.2 Create `fileDetector.ts` to find file chips/cards in conversation DOM
  - [ ] 4.3 Extract file metadata (name, type, size) from DOM attributes and visible labels
  - [ ] 4.4 Create `fileTokenizer.ts` with heuristics for text/code/PDF token estimation
  - [ ] 4.5 Intercept file-upload API responses to capture actual file content or token hints when available
  - [ ] 4.6 Include file tokens in total context calculation via token pipeline
  - [ ] 4.7 Show file count and estimated file tokens in expanded widget view

- [ ] 5.0 Add image token estimation support
  - [x] 5.1 Define `ImageAttachment` type in `shared/types.ts` (width, height, source)
  - [x] 5.2 Create `imageDetector.ts` to find image elements and thumbnails in messages
  - [x] 5.3 Extract image dimensions from DOM (`naturalWidth`/`naturalHeight` or attribute fallbacks)
  - [x] 5.4 Create `imageTokenizer.ts` with OpenAI-style tile-based estimation formula
  - [ ] 5.5 Handle multiple images per message and pasted vs uploaded images
  - [x] 5.6 Account for vision model base/overhead tokens per image
  - [x] 5.7 Show image count and estimated image tokens in expanded widget view

- [ ] 6.0 Refactor token calculation pipeline
  - [x] 6.1 Define `TokenSource` interface and `TokenBreakdown` type (text, files, images, total)
  - [x] 6.2 Create `tokenPipeline.ts` to orchestrate all token sources into a single result
  - [x] 6.3 Keep text encoding logic isolated in `tokenizer.ts` (js-tiktoken, cl100k_base)
  - [x] 6.4 Keep context window lookup decoupled in `modelRegistry.ts` (runtime `liveNetworkLimits` with static fallback)
  - [x] 6.5 Refactor `buildContextStats` to accept `TokenBreakdown` instead of raw message text only
  - [ ] 6.6 Add per-message token breakdown capability (for future per-message UI)
  - [ ] 6.7 Design site-adapter interface (`SiteAdapter`) for multi-provider support (ChatGPT first)
  - [ ] 6.8 Move ChatGPT-specific scrape/model logic into `adapters/chatgpt.ts`

- [ ] 7.0 Update widget UI and state model
  - [x] 7.1 Build collapsed pill widget showing model, compact usage, and percentage
  - [x] 7.2 Build expanded view with model, tokens used, remaining, context, usage, and progress bar
  - [x] 7.3 Add status color coding: green (0–70%), yellow (70–90%), red (90%+)
  - [x] 7.4 Mount widget in Shadow DOM for style isolation from host page
  - [x] 7.5 Show message count in expanded view
  - [ ] 7.6 Extend `WidgetState` with `tokenBreakdown`, `fileCount`, `imageCount`, `detectionSource`
  - [ ] 7.7 Add per-source token rows in expanded view (text / files / images)
  - [ ] 7.8 Show model detection source indicator (network vs DOM vs cached)
  - [ ] 7.9 Add subtle loading/refreshing state during recomputation

- [ ] 8.0 Improve performance and caching
  - [x] 8.1 Debounce DOM mutation updates (400 ms in `observer.ts`)
  - [x] 8.2 Conversation fingerprinting to skip recompute when messages unchanged
  - [x] 8.3 Token count cache for identical conversation text strings
  - [x] 8.4 Poll for URL changes and re-attach observer on navigation (3 s interval)
  - [ ] 8.5 Implement per-message token cache keyed by stable message identity
  - [ ] 8.6 Only rescan DOM messages that changed since last pass (incremental extraction)
  - [ ] 8.7 Filter MutationObserver callbacks to ignore irrelevant subtree changes
  - [ ] 8.8 Profile and verify UI update latency stays under 100 ms for typical conversations
  - [ ] 8.9 Invalidate caches on model change, chat navigation, and file/image attachment events

- [ ] 9.0 Validate accuracy and edge cases
  - [ ] 9.1 Manual test matrix on `chatgpt.com` and `chat.openai.com`
  - [ ] 9.2 Test model switching mid-conversation (DOM and network detection agree)
  - [ ] 9.3 Test long conversations (100+ messages) for performance and count stability
  - [ ] 9.4 Test text/code/PDF file uploads and verify file tokens appear in total
  - [ ] 9.5 Test image paste and image upload scenarios
  - [ ] 9.6 Test empty/new chat, page refresh, and URL navigation between chats
  - [ ] 9.7 Test unknown model fallback (128k default window, "Unknown Model" label)
  - [ ] 9.8 Compare estimates against known tiktoken sample strings for baseline accuracy

- [ ] 10.0 Update documentation and PRD
  - [x] 10.1 MVP README exists with setup, build, and load instructions
  - [ ] 10.2 Update README with network interception, file/image accounting, and architecture diagram
  - [ ] 10.3 Document supported sites, detection methods, and known limitations
  - [ ] 10.4 Add contributor guide for adding new AI chat provider adapters
  - [ ] 10.5 Document token estimation formulas (text, file heuristics, image tiles)


# TODO: Since ChatGPT doesn't have fixed usage limits, we should either find a way to get those limits and estimate the remaining tokens, or drop the "remaining tokens before you hit the limit" text and just leave the context window part.