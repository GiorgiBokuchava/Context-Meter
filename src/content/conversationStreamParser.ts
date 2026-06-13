import type { ParsedConversation } from "./conversationParser";
import {
  buildParsedFromChatGptMessages,
  type ChatGptMessage,
  type ChatGptMetadata,
} from "./conversationParser";

interface StreamState {
  conversationId: string;
  messagesById: Record<string, ChatGptMessage>;
  orderedIds: string[];
  activeMessageId: string | null;
  modelSlug?: string;
}

export interface ConversationStreamAccumulator {
  processChunk(chunk: string): void;
  toParsedConversation(): ParsedConversation | null;
  reset(): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function createStreamState(): StreamState {
  return {
    conversationId: "",
    messagesById: {},
    orderedIds: [],
    activeMessageId: null,
  };
}

function normalizeContentBlocks(
  content: ChatGptMessage["content"],
): Array<{
  content_type?: string;
  parts?: unknown[];
  text?: string;
}> {
  if (!content) return [];
  return Array.isArray(content) ? content : [content];
}

function isHiddenStreamMessage(message: ChatGptMessage): boolean {
  const role = message.author?.role;
  if (!role || role === "system" || role === "tool") return true;
  if (message.metadata?.is_visually_hidden_from_conversation) return true;
  if (role === "assistant") {
    const channel = message.channel;
    if (channel && channel !== "final") return true;
  }
  return false;
}

function isFinalAssistantMessage(message: ChatGptMessage): boolean {
  return (
    message.author?.role === "assistant" &&
    message.channel === "final" &&
    !message.metadata?.is_visually_hidden_from_conversation
  );
}

function mergeMessages(
  existing: ChatGptMessage | undefined,
  incoming: ChatGptMessage,
): ChatGptMessage {
  if (!existing) return structuredClone(incoming);

  const merged: ChatGptMessage = {
    ...existing,
    ...incoming,
    author: incoming.author ?? existing.author,
    metadata: {
      ...existing.metadata,
      ...incoming.metadata,
      attachments:
        incoming.metadata?.attachments ?? existing.metadata?.attachments,
    },
  };

  if (incoming.content !== undefined) {
    merged.content = incoming.content;
  }

  return merged;
}

function upsertMessageId(
  state: StreamState,
  message: ChatGptMessage,
): string | null {
  const id = message.id;
  if (!id) return null;

  if (!state.messagesById[id]) {
    state.orderedIds.push(id);
  }

  state.messagesById[id] = mergeMessages(state.messagesById[id], message);
  return id;
}

function setActiveMessageIfEligible(
  state: StreamState,
  message: ChatGptMessage,
  messageId: string,
): void {
  if (isFinalAssistantMessage(message)) {
    state.activeMessageId = messageId;
  }
}

function upsertInputMessage(state: StreamState, message: ChatGptMessage): void {
  upsertMessageId(state, message);
}

function upsertStreamMessage(state: StreamState, message: ChatGptMessage): void {
  const id = upsertMessageId(state, message);
  if (!id || isHiddenStreamMessage(message)) return;
  setActiveMessageIfEligible(state, message, id);
}

function extractModelSlugFromMetadata(
  metadata: ChatGptMetadata | undefined,
  state: StreamState,
): void {
  if (!metadata) return;

  const slug =
    metadata.resolved_model_slug ??
    metadata.model_slug ??
    metadata.default_model_slug;

  if (slug) state.modelSlug = slug;
}

function findLatestFinalAssistantId(state: StreamState): string | null {
  for (let index = state.orderedIds.length - 1; index >= 0; index -= 1) {
    const id = state.orderedIds[index];
    const message = state.messagesById[id];
    if (message && isFinalAssistantMessage(message)) return id;
  }
  return null;
}

function resolveAppendTargetId(state: StreamState): string | null {
  const activeId = state.activeMessageId;
  const activeMessage = activeId ? state.messagesById[activeId] : undefined;

  if (activeMessage && isFinalAssistantMessage(activeMessage)) {
    return activeId;
  }

  return findLatestFinalAssistantId(state);
}

function ensureTextParts(message: ChatGptMessage): string[] {
  const blocks = normalizeContentBlocks(message.content);

  if (blocks.length === 0) {
    message.content = { content_type: "text", parts: [""] };
    return (message.content as { parts: string[] }).parts;
  }

  const block = blocks[0] as {
    content_type?: string;
    parts?: unknown[];
    text?: string;
  };

  if (!Array.isArray(block.parts)) {
    block.parts = [""];
  }

  if (block.parts.length === 0) {
    block.parts.push("");
  }

  if (typeof block.parts[0] !== "string") {
    block.parts[0] = "";
  }

  message.content = blocks.length === 1 ? blocks[0] : blocks;
  return block.parts as string[];
}

function appendToActiveMessage(state: StreamState, text: string): void {
  if (!text) return;

  const targetId = resolveAppendTargetId(state);
  if (!targetId) return;

  state.activeMessageId = targetId;
  const message = state.messagesById[targetId];
  if (!message) return;

  const parts = ensureTextParts(message);
  parts[0] += text;
}

function mergeMetadata(
  existing: ChatGptMetadata | undefined,
  value: Record<string, unknown>,
  op: string,
): ChatGptMetadata {
  if (op === "replace") {
    return {
      ...existing,
      ...(value as ChatGptMetadata),
    };
  }

  const merged: ChatGptMetadata = {
    ...existing,
    ...(value as ChatGptMetadata),
  };

  if (Array.isArray(value.attachments)) {
    merged.attachments = [
      ...(existing?.attachments ?? []),
      ...value.attachments,
    ];
  }

  return merged;
}

function applyPatchOperation(
  state: StreamState,
  path: string,
  op: string,
  value: unknown,
): void {
  const targetId = resolveAppendTargetId(state) ?? state.activeMessageId;
  if (!targetId) return;

  const message = state.messagesById[targetId];
  if (!message) return;

  state.activeMessageId = targetId;

  if (path === "/message/status" && op === "replace" && typeof value === "string") {
    message.status = value;
    return;
  }

  if (path === "/message/end_turn" && op === "replace") {
    message.end_turn = Boolean(value);
    return;
  }

  if (path === "/message/create_time" && op === "replace" && typeof value === "number") {
    message.create_time = value;
    return;
  }

  if (
    path === "/message/metadata" &&
    (op === "replace" || op === "append") &&
    isRecord(value)
  ) {
    message.metadata = mergeMetadata(message.metadata, value, op);
    extractModelSlugFromMetadata(message.metadata, state);
    return;
  }

  if (
    path === "/message/content/parts/0" &&
    op === "append" &&
    typeof value === "string"
  ) {
    appendToActiveMessage(state, value);
  }
}

function applyPatchList(state: StreamState, patches: unknown[]): void {
  for (const patch of patches) {
    if (!isRecord(patch)) continue;

    const path = typeof patch.p === "string" ? patch.p : "";
    const op = typeof patch.o === "string" ? patch.o : "";
    applyPatchOperation(state, path, op, patch.v);
  }
}

function processStreamEvent(state: StreamState, event: unknown): void {
  if (!isRecord(event)) return;

  const type = typeof event.type === "string" ? event.type : undefined;

  if (type === "input_message" && isRecord(event.input_message)) {
    const inputMessage = event.input_message as ChatGptMessage;
    upsertInputMessage(state, inputMessage);

    if (typeof event.conversation_id === "string") {
      state.conversationId = event.conversation_id;
    }

    extractModelSlugFromMetadata(inputMessage.metadata, state);
    return;
  }

  if (
    (type === "resume_conversation_token" ||
      type === "message_stream_complete") &&
    typeof event.conversation_id === "string"
  ) {
    state.conversationId = event.conversation_id;
    return;
  }

  const nested = event.v;
  if (isRecord(nested) && isRecord(nested.message)) {
    const message = nested.message as ChatGptMessage;
    upsertStreamMessage(state, message);
    extractModelSlugFromMetadata(message.metadata, state);
    return;
  }

  if (event.o === "patch" && Array.isArray(event.v)) {
    applyPatchList(state, event.v);
    return;
  }

  if (typeof event.p === "string" && typeof event.o === "string") {
    applyPatchOperation(state, event.p, event.o, event.v);
    return;
  }

  if (
    typeof event.v === "string" &&
    event.p === undefined &&
    event.o === undefined &&
    type === undefined
  ) {
    appendToActiveMessage(state, event.v);
  }
}

function processSseBlock(state: StreamState, block: string): void {
  if (!block.trim()) return;

  const lines = block.split(/\r?\n/);

  for (const line of lines) {
    if (!line.startsWith("data:")) continue;

    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") continue;

    try {
      processStreamEvent(state, JSON.parse(payload));
    } catch {
      // Ignore malformed SSE JSON chunks.
    }
  }
}

function streamStateToParsedConversation(
  state: StreamState,
): ParsedConversation | null {
  if (state.orderedIds.length === 0 && !state.conversationId) {
    return null;
  }

  const chatMessages = state.orderedIds
    .map((id) => state.messagesById[id])
    .filter((message): message is ChatGptMessage => Boolean(message));

  const parsed = buildParsedFromChatGptMessages(chatMessages);

  return {
    conversationId: state.conversationId,
    modelSlug: state.modelSlug,
    ...parsed,
  };
}

export function createConversationStreamAccumulator(): ConversationStreamAccumulator {
  const state = createStreamState();

  return {
    processChunk(chunk: string) {
      processSseBlock(state, chunk);
    },
    toParsedConversation() {
      return streamStateToParsedConversation(state);
    },
    reset() {
      Object.assign(state, createStreamState());
    },
  };
}

export function parseConversationStream(
  streamText: string,
): ParsedConversation | null {
  if (!streamText.trim()) return null;

  const accumulator = createConversationStreamAccumulator();
  const blocks = streamText.split(/\r?\n\r?\n/);

  for (const block of blocks) {
    accumulator.processChunk(block);
  }

  return accumulator.toParsedConversation();
}
