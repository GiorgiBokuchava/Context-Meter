import type { ParsedConversation } from "../adapters/types";
import type {
  ChatMessage,
  FileAttachment,
  ImageAttachment,
} from "../../shared/types";
import { geminiDebug } from "./geminiDebug";
import { resolveModelContextWindow } from "./geminiContextWindowParser";
import { parseGeminiModelIdentifier } from "./geminiModelParser";
import {
  extractTurnsFromPayload as findTurnsInPayload,
  isGeminiTurn,
  rankTurnsByRecency,
} from "./geminiTurnUtils";

const CONVERSATION_ID_PATTERN = /^c_[a-f0-9]+$/i;
const HEX_CONVERSATION_ID_PATTERN = /^[a-f0-9]{12,}$/i;
const REQUEST_ID_PATTERN = /^r_[a-f0-9]+$/i;
const RESPONSE_ID_PATTERN = /^rc_[a-f0-9]+$/i;

interface ParseDiagnostics {
  duplicateMessagesSkipped: number;
  duplicateAttachmentsSkipped: number;
}

function normalizeConversationId(raw: string): string {
  const trimmed = raw.trim();
  if (CONVERSATION_ID_PATTERN.test(trimmed)) {
    return trimmed.slice(2);
  }
  return trimmed;
}

export function looksLikeGeminiTurn(turn: unknown): boolean {
  return isGeminiTurn(turn);
}

function extractTurnsFromPayload(data: unknown): unknown[] | null {
  const turns = findTurnsInPayload(data);
  if (!turns || turns.length === 0) return null;

  geminiDebug("turn list located", { turnCount: turns.length });
  return turns;
}

export function isGeminiConversationPayload(data: unknown): boolean {
  const turns = extractTurnsFromPayload(data);
  return Boolean(turns && turns.length > 0);
}

export function isFullGeminiConversationSnapshot(data: unknown): boolean {
  const turns = extractTurnsFromPayload(data);
  if (!turns || turns.length === 0) return false;

  if (turns.length >= 2) return true;

  const singleTurn = turns[0];
  if (!Array.isArray(singleTurn)) return false;

  const hasUser =
    Boolean(extractUserTextFromTurn(singleTurn)) ||
    extractAttachmentsFromUserArea(singleTurn[2]).length > 0;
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
  const turns = extractTurnsFromPayload(data);
  if (turns && turns.length > 0) {
    for (const turn of turns) {
      if (!Array.isArray(turn)) continue;
      for (const idBlock of [turn[1], turn[0]]) {
        if (
          Array.isArray(idBlock) &&
          typeof idBlock[0] === "string" &&
          CONVERSATION_ID_PATTERN.test(idBlock[0])
        ) {
          return normalizeConversationId(idBlock[0]);
        }
      }
    }
  }

  if (!Array.isArray(data)) return null;
  return findConversationIdInValue(data);
}

export function extractConversationIdFromPayload(data: unknown): string | null {
  return extractConversationId(data);
}

export { extractModelSlug } from "./geminiModelParser";

function extractUserTextFromTurn(turn: unknown[]): string {
  const userArea = turn[2];
  if (!Array.isArray(userArea)) return "";

  const first = userArea[0];
  if (!Array.isArray(first)) return "";

  const text = first[0];
  return typeof text === "string" ? text.trim() : "";
}

function extractAssistantTextFromTurn(turn: unknown[]): string | null {
  const responseArea = turn[3];
  if (!Array.isArray(responseArea)) return null;

  const block = responseArea[0];
  if (!Array.isArray(block)) return null;

  const compact = block[0];
  if (!Array.isArray(compact)) return null;

  const textContainer = compact[1];
  if (!Array.isArray(textContainer)) return null;

  const text = textContainer[0];
  if (typeof text !== "string") return null;

  const trimmed = text.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function extractUserMessageId(turn: unknown[]): string | null {
  const currentIds = turn[1];
  if (
    Array.isArray(currentIds) &&
    typeof currentIds[1] === "string" &&
    REQUEST_ID_PATTERN.test(currentIds[1])
  ) {
    return currentIds[1];
  }

  const prevIds = turn[0];
  if (
    Array.isArray(prevIds) &&
    typeof prevIds[1] === "string" &&
    REQUEST_ID_PATTERN.test(prevIds[1])
  ) {
    return prevIds[1];
  }

  return null;
}

function extractAssistantMessageId(turn: unknown[]): string | null {
  const currentIds = turn[1];
  if (
    Array.isArray(currentIds) &&
    typeof currentIds[2] === "string" &&
    RESPONSE_ID_PATTERN.test(currentIds[2])
  ) {
    return currentIds[2];
  }

  const responseArea = turn[3];
  if (!Array.isArray(responseArea)) return null;

  const compact = responseArea[0]?.[0];
  if (
    Array.isArray(compact) &&
    typeof compact[0] === "string" &&
    RESPONSE_ID_PATTERN.test(compact[0])
  ) {
    return compact[0];
  }

  return null;
}

interface RawGeminiAttachment {
  name: string;
  mimeType: string;
  blobId: string | null;
  imageUrl: string | null;
  downloadUrl: string | null;
  width: number;
  height: number;
  sizeBytes: number;
}

function isAttachmentEntry(node: unknown): node is unknown[] {
  return (
    Array.isArray(node) &&
    node.length >= 12 &&
    typeof node[2] === "string" &&
    typeof node[11] === "string" &&
    node[11].includes("/")
  );
}

function extractDownloadUrl(entry: unknown[]): string | null {
  if (typeof entry[3] === "string" && entry[3].startsWith("http")) {
    return entry[3];
  }

  const urls = entry[7];
  if (!Array.isArray(urls)) return null;

  for (const url of urls) {
    if (
      typeof url === "string" &&
      url.includes("usercontent.google.com/download")
    ) {
      return url;
    }
  }

  for (const url of urls) {
    if (typeof url === "string" && url.startsWith("http")) {
      return url;
    }
  }

  return null;
}

function parseAttachmentEntry(entry: unknown[]): RawGeminiAttachment | null {
  if (!isAttachmentEntry(entry)) return null;

  const mimeType = entry[11] as string;
  const name = entry[2] as string;
  const blobId = typeof entry[5] === "string" ? entry[5] : null;
  const dims = entry[15];

  let width = 0;
  let height = 0;
  let sizeBytes = 0;
  if (Array.isArray(dims) && dims.length >= 3) {
    width = typeof dims[0] === "number" ? dims[0] : 0;
    height = typeof dims[1] === "number" ? dims[1] : 0;
    sizeBytes = typeof dims[2] === "number" ? dims[2] : 0;
  }

  const imageUrl =
    typeof entry[3] === "string" && entry[3].startsWith("http") ? entry[3] : null;
  const downloadUrl = extractDownloadUrl(entry);

  return {
    name,
    mimeType,
    blobId,
    imageUrl,
    downloadUrl,
    width,
    height,
    sizeBytes,
  };
}

function extractAttachmentsFromUserArea(userArea: unknown): RawGeminiAttachment[] {
  const attachments: RawGeminiAttachment[] = [];
  const seenInArea = new Set<unknown[]>();

  function walk(node: unknown): void {
    if (!Array.isArray(node)) return;

    if (isAttachmentEntry(node)) {
      if (seenInArea.has(node)) return;
      seenInArea.add(node);

      const parsed = parseAttachmentEntry(node);
      if (parsed) attachments.push(parsed);
      return;
    }

    for (const child of node) {
      walk(child);
    }
  }

  walk(userArea);
  return attachments;
}

function imageDedupeKeys(attachment: RawGeminiAttachment): string[] {
  if (attachment.blobId) return [`blob:${attachment.blobId}`];
  if (attachment.imageUrl) return [`url:${attachment.imageUrl}`];
  return [
    `dims:${attachment.name}:${attachment.width}x${attachment.height}:${attachment.sizeBytes}`,
  ];
}

function fileDedupeKeys(attachment: RawGeminiAttachment): string[] {
  if (attachment.blobId) return [`blob:${attachment.blobId}`];
  if (attachment.downloadUrl) return [`url:${attachment.downloadUrl}`];
  return [`file:${attachment.name}:${attachment.mimeType}`];
}

function turnHasAssistantResponse(turn: unknown[]): boolean {
  return Boolean(extractAssistantMessageId(turn) && extractAssistantTextFromTurn(turn));
}

function extractModelDisplayNameFromAssistantArea(
  assistantArea: unknown,
): string | null {
  if (!Array.isArray(assistantArea)) return null;

  const canonical =
    typeof assistantArea[21] === "string" ? assistantArea[21].trim() : "";
  if (canonical) return canonical;

  for (const item of assistantArea) {
    if (typeof item === "string" && parseGeminiModelIdentifier(item)) {
      return item.trim();
    }
  }

  return null;
}

function normalizeGeminiModelDisplayName(rawModel: string): string | undefined {
  const trimmed = rawModel.trim();
  if (!trimmed) return undefined;

  return (
    parseGeminiModelIdentifier(trimmed) ??
    parseGeminiModelIdentifier(`Gemini ${trimmed}`) ??
    undefined
  );
}

function addImageAttachment(
  images: ImageAttachment[],
  seen: Set<string>,
  raw: RawGeminiAttachment,
  sourceMessageId: string | undefined,
  diagnostics: ParseDiagnostics,
): void {
  if (!raw.mimeType.startsWith("image/")) return;
  if (raw.width <= 0 || raw.height <= 0) return;

  const src = raw.imageUrl ?? raw.blobId ?? raw.name;
  const keys = imageDedupeKeys(raw);
  if (keys.some((key) => seen.has(key))) {
    diagnostics.duplicateAttachmentsSkipped += 1;
    return;
  }

  for (const key of keys) seen.add(key);

  images.push({
    id: raw.blobId ?? src,
    src,
    width: raw.width,
    height: raw.height,
    sizeBytes: raw.sizeBytes > 0 ? raw.sizeBytes : undefined,
    sourceMessageId,
  });
}

function addFileAttachment(
  files: FileAttachment[],
  seen: Set<string>,
  raw: RawGeminiAttachment,
  sourceMessageId: string | undefined,
  diagnostics: ParseDiagnostics,
): void {
  if (raw.mimeType.startsWith("image/")) return;

  const keys = fileDedupeKeys(raw);
  if (keys.some((key) => seen.has(key))) {
    diagnostics.duplicateAttachmentsSkipped += 1;
    return;
  }

  for (const key of keys) seen.add(key);

  const id = raw.blobId ?? raw.downloadUrl ?? `${raw.name}:${raw.mimeType}`;

  files.push({
    id,
    name: raw.name,
    mimeType: raw.mimeType,
    sizeBytes: 0,
    sourceMessageId,
    estimatedTokens: 0,
    estimationMethod: "unsupported",
  });
}

interface TurnMessages {
  user: ChatMessage | null;
  assistant: ChatMessage | null;
  modelDisplayName: string | null;
  attachments: RawGeminiAttachment[];
}

function extractTurnMessages(turn: unknown[]): TurnMessages {
  const userId = extractUserMessageId(turn);
  const userText = extractUserTextFromTurn(turn);
  const attachments = extractAttachmentsFromUserArea(turn[2]);
  const hasUserContent = userText.length > 0 || attachments.length > 0;

  const user: ChatMessage | null =
    hasUserContent && userId
      ? { id: userId, role: "user", content: userText }
      : hasUserContent
        ? { role: "user", content: userText }
        : null;

  const assistantId = extractAssistantMessageId(turn);
  const assistantText = extractAssistantTextFromTurn(turn);
  const assistant: ChatMessage | null =
    assistantText && assistantId
      ? { id: assistantId, role: "assistant", content: assistantText }
      : assistantText
        ? { role: "assistant", content: assistantText }
        : null;

  return {
    user,
    assistant,
    modelDisplayName: extractModelDisplayNameFromAssistantArea(turn[3]),
    attachments,
  };
}

function mergeMessagesFromTurns(
  turns: unknown[],
  images: ImageAttachment[],
  files: FileAttachment[],
  diagnostics: ParseDiagnostics,
): ChatMessage[] {
  const messageOrder: string[] = [];
  const messagesByKey = new Map<string, ChatMessage>();
  const imageSeen = new Set<string>();
  const fileSeen = new Set<string>();
  let fallbackCounter = 0;

  const rememberMessage = (
    message: ChatMessage,
    replaceExisting: boolean,
  ): void => {
    const key =
      message.id ??
      `${message.role}:fallback:${fallbackCounter++}:${message.content.slice(0, 32)}`;

    if (messagesByKey.has(key)) {
      diagnostics.duplicateMessagesSkipped += 1;
      if (replaceExisting) {
        messagesByKey.set(key, message);
      }
      return;
    }

    messagesByKey.set(key, message);
    messageOrder.push(key);
  };

  for (const turn of turns) {
    if (!Array.isArray(turn)) continue;

    const extracted = extractTurnMessages(turn);
    const sourceMessageId =
      extracted.user?.id ?? extracted.assistant?.id ?? undefined;

    if (extracted.user) {
      rememberMessage(extracted.user, false);
    }

    if (extracted.assistant) {
      rememberMessage(extracted.assistant, true);
    }

    for (const attachment of extracted.attachments) {
      addImageAttachment(
        images,
        imageSeen,
        attachment,
        sourceMessageId,
        diagnostics,
      );
      addFileAttachment(files, fileSeen, attachment, sourceMessageId, diagnostics);
    }
  }

  return messageOrder
    .map((key) => messagesByKey.get(key))
    .filter((message): message is ChatMessage => Boolean(message));
}

function resolveModelSlug(turns: unknown[]): string | undefined {
  for (const { index, turn, timestamp } of rankTurnsByRecency(turns)) {
    if (!turnHasAssistantResponse(turn)) continue;

    const rawModel = extractModelDisplayNameFromAssistantArea(turn[3]);
    if (!rawModel) continue;

    const modelSlug = normalizeGeminiModelDisplayName(rawModel);
    if (!modelSlug) continue;

    geminiDebug("model resolved from hNvQHb turn", {
      turnIndex: index,
      timestamp,
      rawModel,
      modelSlug,
    });
    return modelSlug;
  }

  return undefined;
}

function formatParsedConversationSnapshot(
  parsed: ParsedConversation,
  turnCount: number,
  diagnostics: ParseDiagnostics,
): Record<string, unknown> {
  return {
    conversationId: parsed.conversationId,
    modelSlug: parsed.modelSlug ?? null,
    modelContextWindow: parsed.modelContextWindow ?? null,
    turnCount,
    duplicateMessagesSkipped: diagnostics.duplicateMessagesSkipped,
    duplicateAttachmentsSkipped: diagnostics.duplicateAttachmentsSkipped,
    messages: parsed.messages.map((message) => ({
      id: message.id ?? null,
      role: message.role,
      text: message.content,
    })),
    images: parsed.images.map((image) => ({
      id: image.id,
      width: image.width,
      height: image.height,
      sizeBytes: image.sizeBytes ?? null,
      sourceMessageId: image.sourceMessageId ?? null,
    })),
    files: parsed.files.map((file) => ({
      id: file.id,
      name: file.name,
      mimeType: file.mimeType,
      sourceMessageId: file.sourceMessageId ?? null,
    })),
  };
}

function logParsedConversationSnapshot(
  parsed: ParsedConversation,
  turnCount: number,
  diagnostics: ParseDiagnostics,
): void {
  const snapshot = formatParsedConversationSnapshot(parsed, turnCount, diagnostics);

  geminiDebug("parsed conversation snapshot", snapshot);
  geminiDebug("parsed conversation snapshot (json)", JSON.stringify(snapshot, null, 2));
}

export function parseGeminiConversationPayload(
  data: unknown,
  urlConversationId: string | null = null,
): ParsedConversation | null {
  if (!isGeminiConversationPayload(data)) return null;

  const turns = extractTurnsFromPayload(data);
  if (!turns) return null;

  const diagnostics: ParseDiagnostics = {
    duplicateMessagesSkipped: 0,
    duplicateAttachmentsSkipped: 0,
  };

  const images: ImageAttachment[] = [];
  const files: FileAttachment[] = [];
  const messages = mergeMessagesFromTurns(turns, images, files, diagnostics);

  if (messages.length === 0) return null;

  const payloadConversationId = extractConversationId(data);
  const conversationId =
    payloadConversationId ??
    urlConversationId ??
    "unknown";

  const modelSlug = resolveModelSlug(turns);
  const modelContextWindow = resolveModelContextWindow(turns, modelSlug);

  const parsed: ParsedConversation = {
    conversationId,
    modelSlug,
    modelContextWindow,
    messages,
    images,
    files,
  };

  logParsedConversationSnapshot(parsed, turns.length, diagnostics);

  return parsed;
}
