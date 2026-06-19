import type { ParsedConversation } from "../adapters/types";
import {
  isGeminiConversationPayload,
  parseGeminiConversationPayload,
  extractConversationIdFromPayload,
} from "./geminiConversationParser";

let parsedConversation: ParsedConversation | null = null;

function conversationContentLength(parsed: ParsedConversation): number {
  return parsed.messages.reduce((total, message) => total + message.content.length, 0);
}

export function resetGeminiConversationState(): void {
  parsedConversation = null;
}

export function hasGeminiConversation(): boolean {
  return parsedConversation !== null && parsedConversation.messages.length > 0;
}

export function getGeminiParsedConversation(): ParsedConversation | null {
  return parsedConversation;
}

function shouldReplaceConversation(
  incoming: ParsedConversation,
  current: ParsedConversation,
): boolean {
  if (incoming.conversationId !== current.conversationId) {
    return true;
  }

  if (incoming.messages.length > current.messages.length) {
    return true;
  }

  if (incoming.messages.length < current.messages.length) {
    return false;
  }

  return conversationContentLength(incoming) >= conversationContentLength(current);
}

export function applyGeminiConversationData(
  data: unknown,
  _source: "full-snapshot" | "partial" | "unknown",
  urlConversationId: string | null,
): boolean {
  if (!isGeminiConversationPayload(data)) return false;

  const payloadConversationId = extractConversationIdFromPayload(data);
  if (urlConversationId) {
    if (!payloadConversationId || payloadConversationId !== urlConversationId) {
      return false;
    }
  }

  const incoming = parseGeminiConversationPayload(data, urlConversationId);
  if (!incoming) return false;

  if (
    urlConversationId &&
    incoming.conversationId !== "unknown" &&
    incoming.conversationId !== urlConversationId
  ) {
    return false;
  }

  if (parsedConversation && !shouldReplaceConversation(incoming, parsedConversation)) {
    return false;
  }

  parsedConversation = incoming;
  return true;
}
