import type { ParsedConversation } from "../adapters/types";
import type { ChatMessage, MessageRole } from "../../shared/types";
import { extractModelSlug } from "./geminiModelParser";
const CONVERSATION_ID_PATTERN = /^c_[a-f0-9]+$/i;
const HEX_CONVERSATION_ID_PATTERN = /^[a-f0-9]{12,}$/i;
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function normalizeConversationId(raw: string): string {
  const trimmed = raw.trim();
  if (CONVERSATION_ID_PATTERN.test(trimmed)) {
    return trimmed.slice(2);
  }
  return trimmed;
}

function extractTextFromParts(parts: unknown): string {
  if (typeof parts === "string") return parts;

  if (!Array.isArray(parts)) return "";

  let text = "";
  for (const part of parts) {
    if (typeof part === "string") {
      text += part;
    } else if (Array.isArray(part) && isNonEmptyString(part[0])) {
      text += part[0];
    } else if (isRecord(part) && isNonEmptyString(part.text)) {
      text += part.text;
    }
  }
  return text.trim();
}

function extractUserTextFromTurn(turn: unknown[]): string | null {
  const direct = turn[2];
  if (Array.isArray(direct)) {
    const nested = direct[0];
    if (Array.isArray(nested) && isNonEmptyString(nested[0])) {
      return nested[0].trim();
    }
    if (isNonEmptyString(direct[0])) {
      return direct[0].trim();
    }
  }
  if (isNonEmptyString(direct)) {
    return direct.trim();
  }
  return null;
}

function extractAssistantTextFromTurn(turn: unknown[]): string | null {
  const responseArea = turn[3];
  if (!Array.isArray(responseArea)) return null;

  const candidates = responseArea[0];
  if (Array.isArray(candidates)) {
    const parts = candidates[1];
    const text = extractTextFromParts(parts);
    if (text) return text;
  }

  const fallback = collectStrings(responseArea, 12_000).join("").trim();
  return fallback || null;
}

function collectStrings(
  value: unknown,
  budget: number,
  depth = 0,
): string[] {
  if (budget <= 0 || depth > 12) return [];

  if (typeof value === "string") {
    if (value.length > 4_000) return [];
    return [value];
  }

  if (!Array.isArray(value)) return [];

  const strings: string[] = [];
  for (const item of value) {
    if (budget <= 0) break;
    const collected = collectStrings(item, budget, depth + 1);
    for (const piece of collected) {
      strings.push(piece);
      budget -= piece.length;
      if (budget <= 0) break;
    }
  }
  return strings;
}

export function looksLikeGeminiTurn(turn: unknown): boolean {
  if (!Array.isArray(turn) || turn.length < 3) return false;

  const userText = extractUserTextFromTurn(turn);
  const assistantText = extractAssistantTextFromTurn(turn);

  return Boolean(userText || assistantText);
}

function selectBestTurnCandidate(candidates: unknown[][]): unknown[] | null {
  let best: unknown[] | null = null;
  let bestContentLength = 0;

  for (const candidate of candidates) {
    // Parse actual messages and measure total content — more robust than counting
    // heuristic "valid turns" since real user/assistant text dwarfs false-positive
    // matches like hex IDs or metadata arrays.
    const messages = parseMessagesFromTurns(candidate);
    const contentLength = messages.reduce((sum, m) => sum + m.content.length, 0);

    if (contentLength > bestContentLength) {
      best = candidate;
      bestContentLength = contentLength;
    }
  }

  return best;
}

export function extractTurnsFromPayload(data: unknown): unknown[] | null {
  if (!Array.isArray(data)) return null;

  const candidates: unknown[][] = [];

  function walk(node: unknown): void {
    if (!Array.isArray(node)) return;

    if (node.some(looksLikeGeminiTurn)) {
      candidates.push(node);
    }

    for (const child of node) {
      walk(child);
    }
  }

  walk(data);

  const best = selectBestTurnCandidate(candidates);

  console.log("[ACM GEMINI TURN CANDIDATES]", {
    candidateCount: candidates.length,
    selectedLength: best?.length ?? 0,
  });

  return best;
}

export function isGeminiConversationPayload(data: unknown): boolean {
  const turns = extractTurnsFromPayload(data);
  if (!turns || turns.length === 0) return false;

  let validTurns = 0;
  for (const turn of turns) {
    if (looksLikeGeminiTurn(turn)) validTurns += 1;
  }

  return validTurns > 0;
}

export function isFullGeminiConversationSnapshot(data: unknown): boolean {
  const turns = extractTurnsFromPayload(data);
  if (!turns) return false;

  if (turns.length >= 2) return true;

  const singleTurn = turns[0];
  if (!Array.isArray(singleTurn)) return false;

  const hasUser = Boolean(extractUserTextFromTurn(singleTurn));
  const hasAssistant = Boolean(extractAssistantTextFromTurn(singleTurn));
  return hasUser && hasAssistant;
}

function findConversationIdInValue(value: unknown, depth = 0): string | null {
  if (depth > 10) return null;

  if (typeof value === "string") {
    if (CONVERSATION_ID_PATTERN.test(value)) {
      return normalizeConversationId(value);
    }
    if (HEX_CONVERSATION_ID_PATTERN.test(value) && value.length <= 32) {
      return value;
    }
    return null;
  }

  if (!Array.isArray(value)) return null;

  for (const item of value) {
    const found = findConversationIdInValue(item, depth + 1);
    if (found) return found;
  }

  return null;
}

export function extractConversationId(data: unknown): string | null {
  if (!Array.isArray(data)) return null;
  return findConversationIdInValue(data);
}

export { extractModelSlug } from "./geminiModelParser";
function parseMessagesFromTurns(turns: unknown[]): ChatMessage[] {
  const messages: ChatMessage[] = [];

  for (const turn of turns) {
    if (!Array.isArray(turn)) continue;

    const userText = extractUserTextFromTurn(turn);
    if (userText) {
      messages.push({ role: "user" as MessageRole, content: userText });
    }

    const assistantText = extractAssistantTextFromTurn(turn);
    if (assistantText) {
      messages.push({ role: "assistant" as MessageRole, content: assistantText });
    }
  }

  return messages;
}

export function parseGeminiConversationPayload(
  data: unknown,
  urlConversationId: string | null = null,
): ParsedConversation | null {
  if (!isGeminiConversationPayload(data)) return null;

  const turns = extractTurnsFromPayload(data);
  if (!turns) return null;

  const messages = parseMessagesFromTurns(turns);
  if (messages.length === 0) return null;

  const conversationId =
    urlConversationId ??
    extractConversationId(data) ??
    "unknown";

  return {
    conversationId,
    modelSlug: extractModelSlug(data) ?? undefined,
    messages,
    images: [],
    files: [],
  };
}
