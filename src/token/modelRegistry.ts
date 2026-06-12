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
};

const DEFAULT_CONTEXT_WINDOW = 128_000;

let liveNetworkLimits: Record<string, number> = {};

function capitalizeSegment(segment: string): string {
  if (!segment) return segment;
  return segment.charAt(0).toUpperCase() + segment.slice(1).toLowerCase();
}

export function normalizeModelName(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

export function normalizeModelSlug(slug: string): string {
  const normalizedSlug = slug.toLowerCase().trim();
  if (!normalizedSlug) return "";

  if (/^o(?:1|3|4)(?:-|$)/.test(normalizedSlug)) {
    return normalizedSlug;
  }

  if (!normalizedSlug.startsWith("gpt-")) {
    return normalizeModelName(slug);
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

function toModelSlug(identifier: string): string {
  return identifier
    .toLowerCase()
    .trim()
    .replace(/^gpt-(\d+)\.(\d+)/, "gpt-$1-$2")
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

function lookupFallbackLimit(modelName: string): number | null {
  const normalized = normalizeModelName(modelName);

  if (FALLBACK_MODEL_CONTEXT_WINDOWS[normalized] !== undefined) {
    return FALLBACK_MODEL_CONTEXT_WINDOWS[normalized];
  }

  for (const [key, window] of Object.entries(FALLBACK_MODEL_CONTEXT_WINDOWS)) {
    if (normalized.startsWith(key)) {
      return window;
    }
  }

  return null;
}

export function updateLiveLimitsRegistry(limits: Record<string, number>): void {
  liveNetworkLimits = { ...liveNetworkLimits, ...limits };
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

  if (FALLBACK_MODEL_CONTEXT_WINDOWS[normalized]) {
    return true;
  }

  return Object.keys(FALLBACK_MODEL_CONTEXT_WINDOWS).some((key) =>
    normalized.startsWith(key),
  );
}
