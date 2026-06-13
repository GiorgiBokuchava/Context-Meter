import {
  parseConversationPayload,
  type ChatGptMessage,
  type ChatGptAttachment,
} from "./conversationParser";

interface MappingNode {
  id?: string;
  message?: ChatGptMessage;
  parent?: string | null;
  children?: string[];
}

export type LocalConversationPayload = {
  conversation_id: string;
  default_model_slug?: string;
  mapping: Record<string, MappingNode>;
};

interface ConversationState {
  conversationId: string;
  defaultModelSlug?: string;
  mapping: Record<string, MappingNode>;
  currentActiveLeafId: string | null;
  latestUserMessageId: string | null;
  latestAssistantMessageId: string | null;
}

const STREAM_COMPLETE_EVENT_TYPES = new Set([
  "resume_conversation_token",
  "message_stream_complete",
]);

let state: ConversationState = createEmptyState();

function createEmptyState(): ConversationState {
  return {
    conversationId: "",
    mapping: {},
    currentActiveLeafId: null,
    latestUserMessageId: null,
    latestAssistantMessageId: null,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asLocalPayload(payload: unknown): LocalConversationPayload | null {
  if (!isRecord(payload) || !isRecord(payload.mapping)) {
    return null;
  }

  return payload as LocalConversationPayload;
}

function mergeChatGptMessage(
  existing: ChatGptMessage | undefined,
  incoming: ChatGptMessage,
): ChatGptMessage {
  const merged: ChatGptMessage = {
    ...existing,
    ...incoming,
    author: incoming.author ?? existing?.author,
    metadata: {
      ...existing?.metadata,
      ...incoming.metadata,
      attachments:
        incoming.metadata?.attachments ?? existing?.metadata?.attachments,
    },
  };

  if (incoming.content !== undefined) {
    merged.content = incoming.content;
  }

  return merged;
}

function mergeMetadata(
  existing: ChatGptMessage["metadata"] | undefined,
  value: Record<string, unknown>,
  op: string,
): ChatGptMessage["metadata"] {
  if (op === "replace") {
    return {
      ...existing,
      ...(value as NonNullable<ChatGptMessage["metadata"]>),
    };
  }

  const merged: NonNullable<ChatGptMessage["metadata"]> = {
    ...existing,
    ...(value as NonNullable<ChatGptMessage["metadata"]>),
  };

  const attachments = (value as { attachments?: unknown }).attachments;
  if (Array.isArray(attachments)) {
    merged.attachments = [
      ...(existing?.attachments ?? []),
      ...(attachments as ChatGptAttachment[]),
    ];
  }

  return merged;
}

function normalizeChildren(children: string[] | undefined): string[] {
  if (!Array.isArray(children)) return [];

  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const child of children) {
    if (typeof child !== "string" || !child || seen.has(child)) continue;
    seen.add(child);
    normalized.push(child);
  }

  return normalized;
}

function mergeNode(
  existing: MappingNode | undefined,
  incoming: MappingNode,
  key: string,
): MappingNode {
  return {
    id: incoming.id ?? existing?.id ?? key,
    message: incoming.message
      ? mergeChatGptMessage(existing?.message, incoming.message)
      : existing?.message,
    parent:
      incoming.parent !== undefined ? incoming.parent : existing?.parent ?? null,
    children: normalizeChildren([
      ...(existing?.children ?? []),
      ...(incoming.children ?? []),
    ]),
  };
}

function rebuildChildrenIndexes(): void {
  for (const node of Object.values(state.mapping)) {
    node.children = [];
  }

  for (const [childId, node] of Object.entries(state.mapping)) {
    const parentId = node.parent;
    if (!parentId) continue;

    const parentNode = state.mapping[parentId];
    if (!parentNode) continue;

    if (!parentNode.children) parentNode.children = [];
    if (!parentNode.children.includes(childId)) {
      parentNode.children.push(childId);
    }
  }
}

function mergeMapping(payload: LocalConversationPayload): void {
  if (typeof payload.conversation_id === "string") {
    state.conversationId = payload.conversation_id;
  }

  if (typeof payload.default_model_slug === "string" && payload.default_model_slug) {
    state.defaultModelSlug = payload.default_model_slug;
  }

  for (const [key, incomingNode] of Object.entries(payload.mapping)) {
    if (!isRecord(incomingNode)) continue;

    const normalizedIncoming: MappingNode = {
      id: typeof incomingNode.id === "string" ? incomingNode.id : key,
      message: isRecord(incomingNode.message)
        ? (incomingNode.message as ChatGptMessage)
        : undefined,
      parent:
        typeof incomingNode.parent === "string"
          ? incomingNode.parent
          : incomingNode.parent === null
            ? null
            : undefined,
      children: Array.isArray(incomingNode.children)
        ? incomingNode.children.filter(
            (child): child is string => typeof child === "string",
          )
        : undefined,
    };

    state.mapping[key] = mergeNode(state.mapping[key], normalizedIncoming, key);
  }

  rebuildChildrenIndexes();
}

function resolveLastVisibleLeafId(visibleMessageIds: string[]): string | null {
  const payload = toPayload();
  if (!payload) return null;

  const parsed = parseConversationPayload(payload, visibleMessageIds);
  if (!parsed?.messages.length) return null;

  return parsed.messages[parsed.messages.length - 1].id ?? null;
}

function getTargetMessageId(): string | null {
  return (
    state.latestAssistantMessageId ??
    state.currentActiveLeafId ??
    state.latestUserMessageId
  );
}

function ensureTextParts(message: ChatGptMessage): string[] {
  const content = message.content;

  if (!content) {
    message.content = { content_type: "text", parts: [""] };
    return (message.content as { parts: string[] }).parts;
  }

  const blocks = Array.isArray(content) ? content : [content];
  const firstBlock = blocks[0] as {
    content_type?: string;
    parts?: unknown[];
    text?: string;
  };

  if (!Array.isArray(firstBlock.parts)) {
    firstBlock.parts = [""];
  }

  if (firstBlock.parts.length === 0) {
    firstBlock.parts.push("");
  }

  if (typeof firstBlock.parts[0] !== "string") {
    firstBlock.parts[0] = "";
  }

  message.content = blocks.length === 1 ? blocks[0] : blocks;
  return firstBlock.parts as string[];
}

function registerMessage(
  message: ChatGptMessage,
  parentId: string | null | undefined,
): string | null {
  const id = message.id;
  if (!id) return null;

  state.mapping[id] = mergeNode(state.mapping[id], {
    id,
    message,
    parent: parentId ?? state.mapping[id]?.parent ?? null,
  }, id);
  state.currentActiveLeafId = id;

  const role = message.author?.role;
  if (role === "user") {
    state.latestUserMessageId = id;
  }
  if (role === "assistant") {
    state.latestAssistantMessageId = id;
  }

  return id;
}

function extractParentId(...sources: unknown[]): string | null {
  for (const source of sources) {
    if (!isRecord(source)) continue;

    for (const key of ["parent", "parent_id", "parentId"]) {
      const value = source[key];
      if (typeof value === "string" && value) return value;
    }
  }

  return null;
}

function extractModelSlugFromMetadata(
  metadata: ChatGptMessage["metadata"] | undefined,
): void {
  if (!metadata) return;

  const slug =
    metadata.resolved_model_slug ??
    metadata.model_slug ??
    metadata.default_model_slug;

  if (slug) {
    state.defaultModelSlug = slug;
  }
}

function appendToMessageText(text: string): void {
  if (!text) return;

  const targetId = getTargetMessageId();
  if (!targetId) return;

  const message = state.mapping[targetId]?.message;
  if (!message) return;

  const parts = ensureTextParts(message);
  parts[0] += text;
}

function applyPatchOperation(
  path: string,
  op: string,
  value: unknown,
): void {
  const targetId = getTargetMessageId();
  if (!targetId) return;

  const message = state.mapping[targetId]?.message;
  if (!message) return;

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
    extractModelSlugFromMetadata(message.metadata);
    return;
  }

  if (
    (path === "/message/content/parts/0" || path === "/message/content") &&
    op === "append" &&
    typeof value === "string"
  ) {
    appendToMessageText(value);
    return;
  }

  if (path === "/message/content" && op === "replace") {
    message.content = value as ChatGptMessage["content"];
  }
}

function applyPatchList(patches: unknown[]): void {
  for (const patch of patches) {
    if (!isRecord(patch)) continue;

    const path = typeof patch.p === "string" ? patch.p : "";
    const op = typeof patch.o === "string" ? patch.o : "";
    applyPatchOperation(path, op, patch.v);
  }
}

function processStreamEvent(event: unknown): void {
  if (!isRecord(event)) return;

  const type = typeof event.type === "string" ? event.type : undefined;

  if (type === "input_message" && isRecord(event.input_message)) {
    const inputMessage = event.input_message as ChatGptMessage;
    const parentId = extractParentId(
      event,
      event.input_message,
      inputMessage,
      inputMessage.metadata,
    );

    registerMessage(inputMessage, parentId ?? state.currentActiveLeafId);

    if (typeof event.conversation_id === "string") {
      state.conversationId = event.conversation_id;
    }

    extractModelSlugFromMetadata(inputMessage.metadata);
    return;
  }

  if (
    STREAM_COMPLETE_EVENT_TYPES.has(type ?? "") &&
    typeof event.conversation_id === "string"
  ) {
    state.conversationId = event.conversation_id;
    return;
  }

  const nested = event.v;
  if (isRecord(nested) && isRecord(nested.message)) {
    const message = nested.message as ChatGptMessage;
    const role = message.author?.role;
    const parentId = extractParentId(event, nested, message, message.metadata);

    registerMessage(
      message,
      parentId ??
        (role === "assistant"
          ? state.latestUserMessageId ?? state.currentActiveLeafId
          : state.currentActiveLeafId),
    );

    extractModelSlugFromMetadata(message.metadata);
    return;
  }

  if (event.o === "patch" && Array.isArray(event.v)) {
    applyPatchList(event.v);
    return;
  }

  if (typeof event.p === "string" && typeof event.o === "string") {
    applyPatchOperation(event.p, event.o, event.v);
    return;
  }

  if (
    typeof event.v === "string" &&
    event.p === undefined &&
    event.o === undefined &&
    type === undefined
  ) {
    appendToMessageText(event.v);
  }
}

function processSseBlock(block: string): void {
  if (!block.trim()) return;

  for (const line of block.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;

    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") continue;

    try {
      processStreamEvent(JSON.parse(payload));
    } catch {
      // Ignore malformed SSE JSON chunks.
    }
  }
}

function processStreamChunkBlocks(chunk: string): void {
  if (!chunk.trim()) return;

  for (const block of chunk.split(/\r?\n\r?\n/)) {
    processSseBlock(block);
  }
}

export function resetConversationState(): void {
  state = createEmptyState();
}

export function initializeFromPayload(payload: unknown): void {
  resetConversationState();
  mergeFullPayload(payload);
}

export function mergeFullPayload(payload: unknown): void {
  const localPayload = asLocalPayload(payload);
  if (!localPayload) return;

  mergeMapping(localPayload);
}

export function beginStreamTurn(visibleMessageIds: string[]): void {
  const resolvedLeaf =
    resolveLastVisibleLeafId(visibleMessageIds) ??
    visibleMessageIds[visibleMessageIds.length - 1] ??
    null;
  if (resolvedLeaf) {
    state.currentActiveLeafId = resolvedLeaf;
  }

  state.latestUserMessageId = null;
  state.latestAssistantMessageId = null;
}

export function applyStreamEvent(event: unknown): void {
  processStreamEvent(event);
}

export function processStreamChunk(chunk: string): void {
  processStreamChunkBlocks(chunk);
}

export function toPayload(): LocalConversationPayload | null {
  if (Object.keys(state.mapping).length === 0 && !state.conversationId) {
    return null;
  }

  return {
    conversation_id: state.conversationId,
    default_model_slug: state.defaultModelSlug,
    mapping: state.mapping,
  };
}

export function getCurrentActiveLeafId(): string | null {
  return state.currentActiveLeafId;
}