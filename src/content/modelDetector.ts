import { normalizeModelName, normalizeModelSlug } from "../token/modelRegistry";
import type { ProviderId } from "./adapters/types";

const MODEL_SELECTORS = [
  '[data-testid="model-switcher-dropdown-button"]',
  '[data-testid*="model-selector"]',
  'button[data-testid*="model"]',
  'header button[class*="model"]',
  'nav button[aria-haspopup="menu"]',
  'main button[aria-haspopup="menu"]',
];

const MODEL_TEXT_PATTERN =
  /Claude\s+(?:Fable|Mythos|Opus|Sonnet|Haiku)\s+[\d.]+|Claude\s+\d(?:\.\d)?\s+(?:Opus|Sonnet|Haiku)|GPT[-\s][\d.]+(?:\s+[\w]+)?|GPT-4o(?:\s+mini)?|o[134](?:-mini|-preview)?|(?:Gemini\s+)?[\d.]+\s+(?:Pro|Flash|Ultra)(?:\s+[\w]+)?|Gemini(?:\s+[\d.]+)?(?:\s+[\w]+)?/i;
const CLAUDE_MODEL_TEXT_PATTERN =
  /(?:Claude\s+)?(?:Fable|Mythos|Opus|Sonnet|Haiku)\s+[\d.]+|Claude\s+\d(?:\.\d)?\s+(?:Opus|Sonnet|Haiku)/i;

const GEMINI_MODEL_SELECTORS = [
  'button[data-test-id="bard-mode-menu-button"]',
  'button[aria-label*="Gemini"]',
  ".model-picker-button",
  "mat-select",
];

export type ModelDetectionSource =
  | "selected"
  | "conversation"
  | "dom"
  | "cache"
  | "fallback";

interface ModelDetectionStrategy {
  source: ModelDetectionSource;
  detect(provider: ProviderId): string | null;
}

const selectedModelSlugByProvider: Partial<Record<ProviderId, string>> = {};
const conversationModelSlugByProvider: Partial<Record<ProviderId, string>> = {};
const lastKnownModelByProvider: Partial<Record<ProviderId, string>> = {};

function getCurrentProvider(): ProviderId {
  if (location.hostname.includes("claude.ai")) return "claude";
  if (location.hostname.includes("gemini.google.com")) return "gemini";
  return "chatgpt";
}

function parseModelFromText(text: string): string | null {
  const match = text.match(MODEL_TEXT_PATTERN);
  if (!match) return null;

  const normalized = match[0].replace(/\s+/g, " ").trim();
  if (/^[\d.]+\s+(?:Pro|Flash|Ultra)/i.test(normalized)) {
    return `Gemini ${normalized}`;
  }

  return normalized;
}

function detectClaudeModelFromDom(): string | null {
  const candidateSelectors = [
    "[data-testid='model-selector-dropdown']",
    "[data-testid*='model-selector']",
    "header button",
    "nav button",
    "main button",
  ];

  for (const selector of candidateSelectors) {
    const buttons = document.querySelectorAll(selector);
    for (const button of buttons) {
      const text = button.textContent?.trim();
      if (!text) continue;

      const match = text.match(CLAUDE_MODEL_TEXT_PATTERN);
      if (match) {
        const found = match[0].replace(/\s+/g, " ").trim();
        if (
          /^(?:Fable|Mythos|Opus|Sonnet|Haiku|2|3|4)/i.test(found) &&
          !/^Claude/i.test(found)
        ) {
          return `Claude ${found}`;
        }
        return found;
      }
    }
  }

  return null;
}

function detectModelFromDom(provider: ProviderId): string | null {
  if (provider === "claude") {
    const claudeModel = detectClaudeModelFromDom();
    if (claudeModel) return claudeModel;
  }

  for (const selector of MODEL_SELECTORS) {
    const el = document.querySelector(selector);
    if (!el?.textContent?.trim()) continue;

    const parsed = parseModelFromText(el.textContent);
    if (parsed) return parsed;
  }

  for (const selector of GEMINI_MODEL_SELECTORS) {
    const el = document.querySelector(selector);
    if (!el?.textContent?.trim()) continue;

    const parsed = parseModelFromText(el.textContent);
    if (parsed) return parsed;
  }

  const headerButtons = document.querySelectorAll(
    "header button, nav button, main button",
  );
  for (const button of headerButtons) {
    const text = button.textContent?.trim();
    if (!text) continue;

    const parsed = parseModelFromText(text);
    if (parsed) return parsed;
  }

  const pageText = document.body.innerText.slice(0, 5000);
  const parsed = parseModelFromText(pageText);
  if (parsed) return parsed;

  return null;
}

function rememberModel(provider: ProviderId, model: string): string {
  const normalized = normalizeModelName(model);
  if (normalized && normalized !== "Unknown Model") {
    lastKnownModelByProvider[provider] = normalized;
  }
  return normalized;
}

const strategies: ModelDetectionStrategy[] = [
  {
    source: "selected",
    detect(provider) {
      const selectedModelSlug = selectedModelSlugByProvider[provider];
      if (!selectedModelSlug) return null;
      return normalizeModelSlug(selectedModelSlug) || null;
    },
  },
  {
    source: "conversation",
    detect(provider) {
      const conversationModelSlug = conversationModelSlugByProvider[provider];
      if (!conversationModelSlug) return null;
      return normalizeModelSlug(conversationModelSlug) || null;
    },
  },
  {
    source: "dom",
    detect(provider) {
      return detectModelFromDom(provider);
    },
  },
  {
    source: "cache",
    detect(provider) {
      return lastKnownModelByProvider[provider] ?? null;
    },
  },
];

const claudeStrategies = [
  strategies[0], // selected
  strategies[2], // dom
  strategies[1], // conversation
  strategies[3], // cache
];

function getStrategiesForProvider(provider: ProviderId): ModelDetectionStrategy[] {
  return provider === "claude" ? claudeStrategies : strategies;
}

export function setSelectedModelSlug(
  slug: string,
  provider: ProviderId = getCurrentProvider(),
): void {
  selectedModelSlugByProvider[provider] = slug.trim();
  const normalized = normalizeModelSlug(selectedModelSlugByProvider[provider] ?? "");
  if (normalized) {
    lastKnownModelByProvider[provider] = normalized;
  }
}

export function setConversationModelSlug(
  slug: string,
  provider: ProviderId = getCurrentProvider(),
): void {
  conversationModelSlugByProvider[provider] = slug.trim();
  const normalized = normalizeModelSlug(
    conversationModelSlugByProvider[provider] ?? "",
  );
  if (normalized) {
    lastKnownModelByProvider[provider] = normalized;
  }
}

export function setNetworkModelSlug(
  slug: string,
  provider: ProviderId = getCurrentProvider(),
): void {
  setConversationModelSlug(slug, provider);
}

export function clearSelectedModelSlug(
  provider: ProviderId = getCurrentProvider(),
): void {
  delete selectedModelSlugByProvider[provider];
}

export function clearModelCache(provider: ProviderId = getCurrentProvider()): void {
  delete selectedModelSlugByProvider[provider];
  delete conversationModelSlugByProvider[provider];
  delete lastKnownModelByProvider[provider];
}

export function detectCurrentModel(
  provider: ProviderId = getCurrentProvider(),
): string {
  for (const strategy of getStrategiesForProvider(provider)) {
    const model = strategy.detect(provider);
    if (model) {
      return rememberModel(provider, model);
    }
  }

  return "Unknown Model";
}

export function getModelDetectionSource(
  provider: ProviderId = getCurrentProvider(),
): ModelDetectionSource {
  for (const strategy of getStrategiesForProvider(provider)) {
    if (strategy.detect(provider)) {
      return strategy.source;
    }
  }

  return "fallback";
}
