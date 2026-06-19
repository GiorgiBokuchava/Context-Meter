import { normalizeModelName } from "../../token/modelRegistry";
import { parseGeminiModelIdentifier } from "./geminiModelParser";
import { extractTurnsFromPayload, rankTurnsByRecency } from "./geminiTurnUtils";

const CONTEXT_WINDOW_LABEL_PATTERN =
  /context\s+window\s+([\d.]+)\s*([kKmM])?/i;

function toLimitRegistryKey(modelName: string): string {
  return modelName
    .toLowerCase()
    .trim()
    .replace(/^gpt-(\d+)\.(\d+)/, "gpt-$1-$2")
    .replace(/(\d+)\.(\d+)/g, "$1-$2")
    .replace(/\s+/g, "-");
}

function normalizeGeminiModelForLimit(modelRaw: string): string | null {
  const trimmed = modelRaw.trim();
  if (!trimmed) return null;

  return (
    parseGeminiModelIdentifier(trimmed) ??
    parseGeminiModelIdentifier(`Gemini ${trimmed}`) ??
    (/^gemini\s+/i.test(trimmed) ? normalizeModelName(trimmed) : null)
  );
}

export function parseContextWindowLabel(label: string): number | null {
  const trimmed = label.trim();
  if (!trimmed) return null;

  const match = trimmed.match(CONTEXT_WINDOW_LABEL_PATTERN);
  if (!match) return null;

  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;

  const unit = (match[2] ?? "").toUpperCase();
  if (unit === "M") return Math.round(value * 1_000_000);
  if (unit === "K") return Math.round(value * 1_000);
  return Math.round(value);
}

export function extractContextWindowFromAssistantMetadata(
  assistantArea: unknown,
): number | null {
  if (!Array.isArray(assistantArea)) return null;

  const metadataBlock = assistantArea[1];
  if (!Array.isArray(metadataBlock)) return null;

  for (const entry of metadataBlock) {
    if (!Array.isArray(entry) || typeof entry[0] !== "string") continue;
    const limit = parseContextWindowLabel(entry[0]);
    if (limit !== null) return limit;
  }

  return null;
}

function registerModelLimit(
  limits: Record<string, number>,
  modelRaw: string,
  contextWindow: number,
): void {
  const normalized = normalizeGeminiModelForLimit(modelRaw);
  if (!normalized || contextWindow <= 0) return;

  limits[toLimitRegistryKey(normalized)] = contextWindow;
}

export function extractGeminiModelLimits(data: unknown): Record<string, number> {
  const limits: Record<string, number> = {};
  const turns = extractTurnsFromPayload(data);
  if (!turns) return limits;

  for (const turn of turns) {
    if (!Array.isArray(turn)) continue;

    const assistantArea = turn[3];
    if (!Array.isArray(assistantArea)) continue;

    const contextWindow = extractContextWindowFromAssistantMetadata(assistantArea);
    if (contextWindow === null) continue;

    const directModel =
      typeof assistantArea[21] === "string" ? assistantArea[21] : null;
    if (directModel) {
      registerModelLimit(limits, directModel, contextWindow);
    }
  }

  return limits;
}

export function resolveModelContextWindow(
  turns: unknown[],
  modelSlug?: string,
): number | undefined {
  const ranked = rankTurnsByRecency(turns);

  for (const { turn } of ranked) {
    const assistantArea = turn[3];
    if (!Array.isArray(assistantArea)) continue;

    const contextWindow = extractContextWindowFromAssistantMetadata(assistantArea);
    if (contextWindow === null) continue;

    const directModel =
      typeof assistantArea[21] === "string" ? assistantArea[21] : null;
    const turnModel = directModel
      ? normalizeGeminiModelForLimit(directModel)
      : null;

    if (!modelSlug || !turnModel || turnModel === modelSlug) {
      return contextWindow;
    }
  }

  if (modelSlug) {
    const knownLimits = extractGeminiModelLimits(turns);
    const slugKey = toLimitRegistryKey(modelSlug);
    if (knownLimits[slugKey] !== undefined) {
      return knownLimits[slugKey];
    }
  }

  return undefined;
}
