/**
 * Extracts Gemini model identifiers from batchexecute payloads.
 * Gemini uses display names like "3.5 Flash" — not always "gemini-3.5-flash".
 */

import { geminiDebug, geminiDebugWarn } from "./geminiDebug";
import { normalizeModelName } from "../../token/modelRegistry";

const GEMINI_SLUG_PATTERN = /^gemini[\w.-]+$/i;
const GEMINI_PREFIXED_NAME_PATTERN = /^gemini\s+(.+)$/i;
const GEMINI_TIER_NAME_PATTERN =
  /^(\d+(?:\.\d+)?)\s+((?:Pro|Flash|Ultra)(?:[- ][\w]+)*)\s*$/i;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function capitalizeWord(word: string): string {
  if (!word) return word;
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

export function parseGeminiModelIdentifier(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;

  if (GEMINI_SLUG_PATTERN.test(trimmed) && trimmed.includes("-")) {
    return trimmed.toLowerCase();
  }

  const prefixed = trimmed.match(GEMINI_PREFIXED_NAME_PATTERN);
  if (prefixed) {
    const tierMatch = prefixed[1].trim().match(GEMINI_TIER_NAME_PATTERN);
    if (tierMatch) {
      const tier = tierMatch[2]
        .split(/[-\s]+/)
        .filter(Boolean)
        .map(capitalizeWord)
        .join(" ");
      return normalizeModelName(`Gemini ${tierMatch[1]} ${tier}`);
    }
    return null;
  }

  const tierMatch = trimmed.match(GEMINI_TIER_NAME_PATTERN);
  if (tierMatch) {
    const tier = tierMatch[2]
      .split(/[-\s]+/)
      .filter(Boolean)
      .map(capitalizeWord)
      .join(" ");
    return normalizeModelName(`Gemini ${tierMatch[1]} ${tier}`);
  }

  return null;
}

export function isAuthoritativeGeminiModelName(raw: string): boolean {
  return parseGeminiModelIdentifier(raw) !== null;
}

function looksLikeModelMetadataArray(arr: unknown[]): boolean {
  const strings = arr.filter(isNonEmptyString);
  if (strings.length !== 1) return false;

  const nullCount = arr.filter((item) => item === null).length;
  const numberCount = arr.filter((item) => typeof item === "number").length;

  return nullCount >= 1 && numberCount >= 1 && Boolean(parseGeminiModelIdentifier(strings[0]));
}

function findModelInValue(value: unknown, depth = 0): string | null {
  if (depth > 14) return null;

  if (typeof value === "string") {
    return parseGeminiModelIdentifier(value);
  }

  if (!Array.isArray(value)) return null;

  if (looksLikeModelMetadataArray(value)) {
    for (const item of value) {
      if (isNonEmptyString(item)) {
        const parsed = parseGeminiModelIdentifier(item);
        if (parsed) return parsed;
      }
    }
  }

  for (const item of value) {
    const found = findModelInValue(item, depth + 1);
    if (found) return found;
  }

  return null;
}

function extractModelFromTopLevelMetadata(data: unknown[]): string | null {
  for (let index = 1; index < data.length; index += 1) {
    const candidate = data[index];
    if (typeof candidate === "string") {
      const parsed = parseGeminiModelIdentifier(candidate);
      if (parsed) return parsed;
    }

    if (Array.isArray(candidate)) {
      if (looksLikeModelMetadataArray(candidate)) {
        for (const item of candidate) {
          if (isNonEmptyString(item)) {
            const parsed = parseGeminiModelIdentifier(item);
            if (parsed) return parsed;
          }
        }
      }

      const parsed = findModelInValue(candidate, 0);
      if (parsed) return parsed;
    }
  }

  return null;
}

function collectCandidateModelStrings(
  value: unknown,
  results: string[],
  depth = 0,
): void {
  if (depth > 10 || results.length >= 20) return;

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (
      trimmed.length >= 3 &&
      trimmed.length <= 64 &&
      /(?:pro|flash|ultra|gemini|\d+\.\d+)/i.test(trimmed)
    ) {
      results.push(trimmed);
    }
    return;
  }

  if (!Array.isArray(value)) return;

  for (const item of value) {
    collectCandidateModelStrings(item, results, depth + 1);
  }
}

export function extractModelSlug(
  data: unknown,
  options: { logContext?: string } = {},
): string | null {
  if (!Array.isArray(data)) {
    if (options.logContext) {
      geminiDebugWarn(`model extract: payload is not an array (${options.logContext})`);
    }
    return null;
  }

  const fromMetadata = extractModelFromTopLevelMetadata(data);
  if (fromMetadata) {
    geminiDebug(`model extract: found in metadata${options.logContext ? ` (${options.logContext})` : ""}`, {
      raw: fromMetadata,
    });
    return fromMetadata;
  }

  const fromTree = findModelInValue(data);
  if (fromTree) {
    geminiDebug(`model extract: found in tree${options.logContext ? ` (${options.logContext})` : ""}`, {
      raw: fromTree,
    });
    return fromTree;
  }

  if (options.logContext) {
    const candidates: string[] = [];
    collectCandidateModelStrings(data, candidates);
    geminiDebugWarn(`model extract: no match${options.logContext ? ` (${options.logContext})` : ""}`, {
      topLevelTypes: data.slice(0, 8).map((item) =>
        Array.isArray(item) ? `array[${item.length}]` : typeof item,
      ),
      candidateStrings: [...new Set(candidates)].slice(0, 15),
    });
  }

  return null;
}
