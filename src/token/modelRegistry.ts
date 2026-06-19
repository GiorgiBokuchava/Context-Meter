const FALLBACK_MODEL_CONTEXT_WINDOWS: Record<string, number> = {
  "GPT-5.5": 128_000,
  "GPT-5.5 Thinking": 128_000,
  "GPT-5.4": 128_000,
  "GPT-5.4 Thinking": 128_000,
  "GPT-5.3": 128_000,
  "GPT-5.2": 128_000,
  "GPT-5.1": 128_000,
  "GPT-5": 128_000,
  "GPT-4o": 128_000,
  "GPT-4o mini": 128_000,
  "GPT-4.1": 1_000_000,
  "GPT-4.1 mini": 1_000_000,
  "GPT-4.1 nano": 1_000_000,
  o3: 200_000,
  "o3-mini": 200_000,
  "o4-mini": 200_000,
  o1: 200_000,
  "o1-mini": 128_000,
  "o1-preview": 128_000,
  "Claude Fable 5": 1_000_000,
  "Claude Mythos 5": 1_000_000,
  "Claude Mythos Preview": 1_000_000,
  "Claude Opus 4.8": 1_000_000,
  "Claude Opus 4.7": 1_000_000,
  "Claude Opus 4.6": 1_000_000,
  "Claude Opus 4.5": 200_000,
  "Claude Opus 4.1": 200_000,
  "Claude Opus 4": 200_000,
  "Claude Sonnet 4.6": 1_000_000,
  "Claude Sonnet 4.5": 200_000,
  "Claude Sonnet 4": 200_000,
  "Claude Haiku 4.5": 200_000,
  "Claude 3.7 Sonnet": 200_000,
  "Claude 3.5 Sonnet": 200_000,
  "Claude 3.5 Haiku": 200_000,
  "Claude 3 Opus": 200_000,
  "Claude 3 Sonnet": 200_000,
  "Claude 3 Haiku": 200_000,
  "Claude 2.1": 200_000,
  "Claude 2": 100_000,
  "Gemini 3 Pro": 1_000_000,
  "Gemini 3 Flash": 1_000_000,
  "Gemini 3.5 Pro": 1_000_000,
  "Gemini 3.5 Flash": 1_000_000,
  "Gemini 2.5 Pro": 1_000_000,
  "Gemini 2.5 Flash": 1_000_000,
  "Gemini 2.0 Flash": 1_000_000,
  "Gemini 2.0 Flash Thinking": 1_000_000,
  "Gemini 1.5 Pro": 1_000_000,
  "Gemini 1.5 Flash": 1_000_000,
};

const DEFAULT_CONTEXT_WINDOW = 128_000;

let liveNetworkLimits: Record<string, number> = {};

function capitalizeSegment(segment: string): string {
  if (!segment) return segment;
  return segment.charAt(0).toUpperCase() + segment.slice(1).toLowerCase();
}

function collapseWhitespace(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

function canonicalizeGeminiDisplayName(raw: string): string {
  const collapsed = collapseWhitespace(raw);
  const withoutPrefix = collapsed.replace(/^gemini\s+/i, "").trim();
  if (!withoutPrefix) return "Gemini";

  const versionMatch = withoutPrefix.match(/^(\d+(?:\.\d+)?)\s+(.+)$/);
  if (versionMatch) {
    const tier = versionMatch[2]
      .split(/\s+/)
      .filter(Boolean)
      .map(capitalizeSegment)
      .join(" ");
    return `Gemini ${versionMatch[1]} ${tier}`;
  }

  return `Gemini ${withoutPrefix
    .split(/\s+/)
    .filter(Boolean)
    .map(capitalizeSegment)
    .join(" ")}`;
}

export function normalizeModelName(raw: string): string {
  const collapsed = collapseWhitespace(raw);
  if (!collapsed) return collapsed;

  if (/^gemini(\s|[-_])/i.test(collapsed)) {
    return canonicalizeGeminiDisplayName(collapsed);
  }

  const slugNormalized = normalizeModelSlug(collapsed);
  return slugNormalized || collapsed;
}

export function normalizeModelSlug(slug: string): string {
  const normalizedSlug = slug.toLowerCase().trim();
  if (!normalizedSlug) return "";

  if (normalizedSlug.startsWith("claude-")) {
    return normalizeClaudeModelSlug(normalizedSlug);
  }

  if (normalizedSlug.startsWith("gemini-") || normalizedSlug.startsWith("gemini")) {
    return normalizeGeminiModelSlug(normalizedSlug);
  }

  const geminiTierMatch = normalizedSlug.match(
    /^(\d+(?:\.\d+)?)\s+(pro|flash|ultra)(?:\s+([\w][\w\s-]*))?$/,
  );
  if (geminiTierMatch) {
    const suffix = geminiTierMatch[3]
      ? ` ${capitalizeSegment(geminiTierMatch[3])}`
      : "";
    return `Gemini ${geminiTierMatch[1]} ${capitalizeSegment(geminiTierMatch[2])}${suffix}`;
  }

  if (normalizedSlug.startsWith("gemini ")) {
    return canonicalizeGeminiDisplayName(slug);
  }

  if (/^o(?:1|3|4)(?:-|$)/.test(normalizedSlug)) {
    return normalizedSlug;
  }

  if (!normalizedSlug.startsWith("gpt-")) {
    if (normalizedSlug.startsWith("gemini")) {
      return canonicalizeGeminiDisplayName(slug);
    }
    return collapseWhitespace(slug);
  }

  const parts = normalizedSlug.slice(4).split("-");

  if (parts[0] === "4o") {
    const suffix = parts.slice(1).map(capitalizeSegment).join(" ");
    return suffix ? `GPT-4o ${suffix}` : "GPT-4o";
  }

  if (/^\d+\.\d+$/.test(parts[0])) {
    const suffix = parts.slice(1).map(capitalizeSegment).join(" ");
    return suffix ? `GPT-${parts[0]} ${suffix}` : `GPT-${parts[0]}`;
  }

  if (/^\d+$/.test(parts[0]) && parts[1] && /^\d+$/.test(parts[1])) {
    const version = `${parts[0]}.${parts[1]}`;
    const suffix = parts.slice(2).map(capitalizeSegment).join(" ");
    return suffix ? `GPT-${version} ${suffix}` : `GPT-${version}`;
  }

  const suffix = parts.slice(1).map(capitalizeSegment).join(" ");
  return suffix ? `GPT-${parts[0]} ${suffix}` : `GPT-${parts[0]}`;
}

function normalizeClaudeModelSlug(normalizedSlug: string): string {
  const parts = normalizedSlug.split("-").filter(Boolean);
  if (parts.length < 2) return collapseWhitespace(normalizedSlug);

  if (parts[1] === "mythos" && parts[2] === "preview") {
    return "Claude Mythos Preview";
  }

  if (/^\d+$/.test(parts[1])) {
    const numericVersionParts = [parts[1]];
    let index = 2;
    while (
      index < parts.length &&
      /^\d+$/.test(parts[index]) &&
      !isClaudeReleaseDatePart(parts[index])
    ) {
      numericVersionParts.push(parts[index]);
      index += 1;
    }

    const suffix = parts
      .slice(index)
      .filter((part) => !isClaudeReleaseDatePart(part))
      .map(capitalizeSegment)
      .join(" ");
    return suffix
      ? `Claude ${numericVersionParts.join(".")} ${suffix}`
      : `Claude ${numericVersionParts.join(".")}`;
  }

  const family = capitalizeSegment(parts[1]);
  const versionParts: string[] = [];
  let index = 2;

  while (
    index < parts.length &&
    /^\d+$/.test(parts[index]) &&
    !isClaudeReleaseDatePart(parts[index])
  ) {
    versionParts.push(parts[index]);
    index += 1;
  }

  if (versionParts.length > 0) {
    return `Claude ${family} ${versionParts.join(".")}`;
  }

  return `Claude ${family}`;
}

function isClaudeReleaseDatePart(part: string): boolean {
  return /^\d{8}$/.test(part);
}

function normalizeGeminiModelSlug(normalizedSlug: string): string {
  const slug = normalizedSlug.replace(/^gemini[-_]?/i, "").trim();
  if (!slug) return "Gemini";

  const parts = slug.split(/[-_]/).filter(Boolean);
  if (parts.length === 0) return "Gemini";

  const versionParts: string[] = [];
  let index = 0;

  while (index < parts.length && /^\d/.test(parts[index])) {
    versionParts.push(parts[index]);
    index += 1;
  }

  const suffix = parts
    .slice(index)
    .map(capitalizeSegment)
    .join(" ");

  if (versionParts.length > 0 && suffix) {
    return `Gemini ${versionParts.join(".")} ${suffix}`;
  }

  if (versionParts.length > 0) {
    return `Gemini ${versionParts.join(".")}`;
  }

  return suffix ? `Gemini ${suffix}` : "Gemini";
}

function toModelSlug(identifier: string): string {
  return identifier
    .toLowerCase()
    .trim()
    .replace(/^gpt-(\d+)\.(\d+)/, "gpt-$1-$2")
    .replace(/(\d+)\.(\d+)/g, "$1-$2")
    .replace(/\s+/g, "-");
}

function lookupLiveLimit(slug: string): number | null {
  if (liveNetworkLimits[slug] !== undefined) {
    return liveNetworkLimits[slug];
  }

  let bestMatch: { key: string; value: number } | null = null;

  for (const [key, value] of Object.entries(liveNetworkLimits)) {
    if (slug.startsWith(key) || key.startsWith(slug)) {
      if (!bestMatch || key.length > bestMatch.key.length) {
        bestMatch = { key, value };
      }
    }
  }

  return bestMatch?.value ?? null;
}

function findFallbackRegistryKey(modelName: string): string | null {
  const normalized = normalizeModelName(modelName);

  if (FALLBACK_MODEL_CONTEXT_WINDOWS[normalized] !== undefined) {
    return normalized;
  }

  const normalizedLower = normalized.toLowerCase();

  for (const key of Object.keys(FALLBACK_MODEL_CONTEXT_WINDOWS)) {
    if (key.toLowerCase() === normalizedLower) {
      return key;
    }
  }

  for (const key of Object.keys(FALLBACK_MODEL_CONTEXT_WINDOWS)) {
    if (normalizedLower.startsWith(key.toLowerCase())) {
      return key;
    }
  }

  return null;
}

function lookupFallbackLimit(modelName: string): number | null {
  const key = findFallbackRegistryKey(modelName);
  if (!key) return null;
  return FALLBACK_MODEL_CONTEXT_WINDOWS[key];
}

export function updateLiveLimitsRegistry(limits: Record<string, number>): void {
  liveNetworkLimits = { ...liveNetworkLimits, ...limits };
}

export function registerModelContextLimit(
  modelName: string,
  contextWindow: number,
): void {
  if (!modelName.trim() || contextWindow <= 0) return;

  const normalized = normalizeModelName(modelName);
  const slug = toModelSlug(normalized);
  updateLiveLimitsRegistry({ [slug]: contextWindow });
}

export function hasLiveLimits(): boolean {
  return Object.keys(liveNetworkLimits).length > 0;
}

export function getContextWindow(modelIdentifier: string): number {
  const normalized = normalizeModelName(modelIdentifier);
  const slug = toModelSlug(normalized);

  const liveLimit = lookupLiveLimit(slug);
  if (liveLimit !== null) {
    return liveLimit;
  }

  const fallbackLimit = lookupFallbackLimit(normalized);
  if (fallbackLimit !== null) {
    return fallbackLimit;
  }

  return DEFAULT_CONTEXT_WINDOW;
}

export function isKnownModel(modelName: string): boolean {
  const normalized = normalizeModelName(modelName);
  const slug = toModelSlug(normalized);

  if (lookupLiveLimit(slug) !== null) {
    return true;
  }

  return findFallbackRegistryKey(normalized) !== null;
}
