import { normalizeModelName, normalizeModelSlug } from "../token/modelRegistry";

const MODEL_SELECTORS = [
  '[data-testid="model-switcher-dropdown-button"]',
  'button[data-testid*="model"]',
  'header button[class*="model"]',
  'nav button[aria-haspopup="menu"]',
];

const MODEL_TEXT_PATTERN =
  /GPT[-\s][\d.]+(?:\s+[\w]+)?|GPT-4o(?:\s+mini)?|o[134](?:-mini|-preview)?|(?:Gemini\s+)?[\d.]+\s+(?:Pro|Flash|Ultra)(?:\s+[\w]+)?|Gemini(?:\s+[\d.]+)?(?:\s+[\w]+)?/i;

const GEMINI_MODEL_SELECTORS = [
  'button[data-test-id="bard-mode-menu-button"]',
  'button[aria-label*="Gemini"]',
  ".model-picker-button",
  "mat-select",
];

export type ModelDetectionSource = "network" | "dom" | "cache" | "fallback";

interface ModelDetectionStrategy {
  source: ModelDetectionSource;
  detect(): string | null;
}

let networkModelSlug: string | null = null;
let lastKnownModel: string | null = null;

function parseModelFromText(text: string): string | null {
  const match = text.match(MODEL_TEXT_PATTERN);
  if (!match) return null;

  const normalized = match[0].replace(/\s+/g, " ").trim();
  if (/^[\d.]+\s+(?:Pro|Flash|Ultra)/i.test(normalized)) {
    return `Gemini ${normalized}`;
  }

  return normalized;
}

function detectModelFromDom(): string | null {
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

  const headerButtons = document.querySelectorAll("header button, nav button");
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

function rememberModel(model: string): string {
  const normalized = normalizeModelName(model);
  if (normalized && normalized !== "Unknown Model") {
    lastKnownModel = normalized;
  }
  return normalized;
}

const strategies: ModelDetectionStrategy[] = [
  {
    source: "network",
    detect() {
      if (!networkModelSlug) return null;
      return normalizeModelSlug(networkModelSlug) || null;
    },
  },
  {
    source: "dom",
    detect: detectModelFromDom,
  },
  {
    source: "cache",
    detect() {
      return lastKnownModel;
    },
  },
];

export function setNetworkModelSlug(slug: string): void {
  console.log(
    "[ACM NETWORK MODEL SET]",
    slug,
  );

  networkModelSlug = slug.trim();
  const normalized = normalizeModelSlug(networkModelSlug);
  if (normalized) {
    lastKnownModel = normalized;
  }
}

export function clearModelCache(): void {
  networkModelSlug = null;
  lastKnownModel = null;
}

export function detectCurrentModel(): string {
  for (const strategy of strategies) {
    const model = strategy.detect();
    if (model) {
      console.log(
        "[ACM MODEL DETECTED]",
        strategy.source,
        model,
      );
      return rememberModel(model);
    }
  }

  return "Unknown Model";
}

export function getModelDetectionSource(): ModelDetectionSource {
  for (const strategy of strategies) {
    if (strategy.detect()) {
      return strategy.source;
    }
  }

  return "fallback";
}
