import type {
  ChatMessage,
  FileAttachment,
  ImageAttachment,
  MessageRole,
} from "../shared/types";
import type { ParsedConversation } from "./adapters/types";

interface MappingNode {
  id?: string;
  message?: ChatGptMessage;
  parent?: string | null;
  children?: string[];
}

interface ChatGptMessage {
  id?: string;
  author?: { role?: string };
  content?: ChatGptContent | ChatGptContent[];
  metadata?: ChatGptMetadata;
  status?: string;
  create_time?: number;
  update_time?: number;
  channel?: string;
  end_turn?: boolean;
}

export type { ChatGptMessage, ChatGptContent, ChatGptMetadata, ChatGptAttachment };

interface ChatGptContent {
  content_type?: string;
  parts?: unknown[];
  text?: string;
}

interface ChatGptAttachment {
  id?: string;
  size?: number;
  name?: string;
  mime_type?: string;
  width?: number;
  height?: number;
  source?: string;
  file_token_size?: number;
}

interface ChatGptMetadata {
  is_visually_hidden_from_conversation?: boolean;
  resolved_model_slug?: string;
  model_slug?: string;
  default_model_slug?: string;
  attachments?: ChatGptAttachment[];
}

interface ConversationPayload {
  conversation_id?: string;
  default_model_slug?: string;
  mapping?: Record<string, MappingNode>;
}

export type { ParsedConversation } from "./adapters/types";

const SKIP_CONTENT_TYPES = new Set([
  "model_editable_context",
  "thoughts",
  "reasoning_recap",
  "tether_browsing_display",
]);

const TEXT_LIKE_MIME_PREFIXES = ["text/"];
const TEXT_LIKE_MIME_TYPES = new Set([
  "application/json",
  "application/xml",
  "application/javascript",
]);

const TEXT_LIKE_EXTENSIONS = new Set([
  ".md",
  ".txt",
  ".csv",
  ".json",
  ".xml",
  ".yaml",
  ".yml",
  ".py",
  ".js",
  ".ts",
  ".tsx",
  ".jsx",
  ".html",
  ".css",
  ".sql",
  ".cs",
  ".java",
  ".cpp",
  ".c",
  ".go",
  ".rs",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asPayload(payload: unknown): ConversationPayload | null {
  if (!isRecord(payload) || !isRecord(payload.mapping)) {
    return null;
  }

  return payload as ConversationPayload;
}

function getMessageTime(message?: ChatGptMessage): number {
  if (!message) return 0;
  return message.update_time ?? message.create_time ?? 0;
}

function isVisibleUserAssistantMessage(message: ChatGptMessage): boolean {
  const role = message.author?.role;
  if (role !== "user" && role !== "assistant") return false;
  if (message.metadata?.is_visually_hidden_from_conversation) return false;
  return true;
}

function isIdealFinalAssistantLeaf(message?: ChatGptMessage): boolean {
  if (!message) return false;
  return (
    message.author?.role === "assistant" &&
    message.channel === "final" &&
    message.status === "finished_successfully" &&
    !message.metadata?.is_visually_hidden_from_conversation
  );
}

export function resolveMappingNode(
  mapping: Record<string, MappingNode>,
  ref: string | null | undefined,
): MappingNode | undefined {
  if (!ref) return undefined;
  if (mapping[ref]) return mapping[ref];
  return findNodeByMessageId(mapping, ref);
}

export function findMappingKey(
  mapping: Record<string, MappingNode>,
  node: MappingNode,
): string | null {
  for (const [key, candidate] of Object.entries(mapping)) {
    if (candidate === node) return key;
  }

  return node.id ?? node.message?.id ?? null;
}

function buildPathFromLeaf(
  mapping: Record<string, MappingNode>,
  leaf: MappingNode,
): MappingNode[] {
  const path: MappingNode[] = [];
  let current: MappingNode | undefined = leaf;

  while (current) {
    path.push(current);
    current = resolveMappingNode(mapping, current.parent);
  }

  return path.reverse();
}

function countVisibleMessagesOnPath(path: MappingNode[]): number {
  return path.filter(
    (node) => node.message && isVisibleUserAssistantMessage(node.message),
  ).length;
}

function scoreLeaf(node: MappingNode, path: MappingNode[]): number {
  let score = 0;
  const message = node.message;
  const visibleCount = countVisibleMessagesOnPath(path);

  score += visibleCount * 10_000;

  if (isIdealFinalAssistantLeaf(message)) {
    score += 100_000;
  }

  if (message?.status === "finished_successfully") score += 1_000;
  if (message?.author?.role === "assistant" && message.channel === "final") {
    score += 500;
  }

  score += getMessageTime(message) / 1_000_000_000;

  return score;
}

export function findNodeByMessageId(
  mapping: Record<string, MappingNode>,
  messageId: string,
): MappingNode | undefined {
  const byKey = mapping[messageId];
  if (byKey) return byKey;

  return Object.values(mapping).find(
    (node) => node.message?.id === messageId || node.id === messageId,
  );
}

function resolveActivePathFromVisibleIds(
  mapping: Record<string, MappingNode>,
  visibleMessageIds: string[],
): MappingNode[] | null {
  const matchingIds = visibleMessageIds.filter(
    (id) => findNodeByMessageId(mapping, id) !== undefined,
  );

  if (matchingIds.length === 0) return null;

  const anchorId = matchingIds[matchingIds.length - 1];
  const anchorNode = findNodeByMessageId(mapping, anchorId);
  if (!anchorNode) return null;

  return buildPathFromLeaf(mapping, anchorNode);
}

function resolveActivePathHeuristic(
  mapping: Record<string, MappingNode>,
): MappingNode[] {
  const nodes = Object.values(mapping);

  const leaves = nodes.filter(
    (node) => !node.children || node.children.length === 0,
  );

  if (leaves.length > 0) {
    const leavesWithVisiblePath = leaves.filter((leaf) => {
      const path = buildPathFromLeaf(mapping, leaf);
      return countVisibleMessagesOnPath(path) > 0;
    });

    const candidates =
      leavesWithVisiblePath.length > 0 ? leavesWithVisiblePath : leaves;

    const bestLeaf = candidates.reduce((best, node) => {
      const path = buildPathFromLeaf(mapping, node);
      const bestPath = buildPathFromLeaf(mapping, best);
      const score = scoreLeaf(node, path);
      const bestScore = scoreLeaf(best, bestPath);
      if (score > bestScore) return node;
      if (
        score === bestScore &&
        getMessageTime(node.message) > getMessageTime(best.message)
      ) {
        return node;
      }
      return best;
    }, candidates[0]);

    return buildPathFromLeaf(mapping, bestLeaf);
  }

  const visibleNodes = nodes
    .filter(
      (node) => node.message && isVisibleUserAssistantMessage(node.message),
    )
    .sort((a, b) => getMessageTime(a.message) - getMessageTime(b.message));

  if (visibleNodes.length > 0) {
    return buildPathFromLeaf(
      mapping,
      visibleNodes[visibleNodes.length - 1],
    );
  }

  return nodes
    .filter((node) => node.message)
    .sort((a, b) => getMessageTime(a.message) - getMessageTime(b.message));
}

function resolveActivePath(
  mapping: Record<string, MappingNode>,
  visibleMessageIds?: string[],
): MappingNode[] {
  if (visibleMessageIds && visibleMessageIds.length > 0) {
    const domPath = resolveActivePathFromVisibleIds(mapping, visibleMessageIds);
    if (domPath) return domPath;
  }

  return resolveActivePathHeuristic(mapping);
}

function shouldSkipMessage(message: ChatGptMessage): boolean {
  const role = message.author?.role;
  if (!role || role === "system" || role === "tool") return true;
  if (message.metadata?.is_visually_hidden_from_conversation) return true;
  if (role !== "user" && role !== "assistant") return true;

  if (role === "assistant") {
    const channel = message.channel;
    if (channel && channel !== "final") return true;
  }

  return false;
}

function normalizeContentBlocks(
  content: ChatGptContent | ChatGptContent[] | undefined,
): ChatGptContent[] {
  if (!content) return [];
  return Array.isArray(content) ? content : [content];
}

function extractTextFromParts(parts: unknown[]): string {
  const chunks: string[] = [];

  for (const part of parts) {
    if (typeof part === "string" && part.trim()) {
      chunks.push(part.trim());
    }
  }

  return chunks.join("\n");
}

function extractTextFromContentBlocks(
  blocks: ChatGptContent[],
): string {
  const chunks: string[] = [];

  for (const block of blocks) {
    const contentType = block.content_type;
    if (!contentType || SKIP_CONTENT_TYPES.has(contentType)) continue;

    if (contentType === "text" && Array.isArray(block.parts)) {
      const text = extractTextFromParts(block.parts);
      if (text) chunks.push(text);
      continue;
    }

    if (contentType === "multimodal_text" && Array.isArray(block.parts)) {
      const text = extractTextFromParts(block.parts);
      if (text) chunks.push(text);
      continue;
    }

    if (contentType === "code" && typeof block.text === "string" && block.text.trim()) {
      chunks.push(block.text.trim());
    }
  }

  return chunks.join("\n").trim();
}

function isImageAssetPart(part: unknown): part is Record<string, unknown> {
  return (
    isRecord(part) &&
    part.content_type === "image_asset_pointer" &&
    typeof part.asset_pointer === "string"
  );
}

function getImageDedupeKeys(candidate: {
  id?: string;
  src: string;
  width: number;
  height: number;
  sizeBytes?: number;
  sourceMessageId?: string;
}): string[] {
  const keys = new Set<string>();

  if (candidate.id) keys.add(`id:${candidate.id}`);
  if (candidate.src && candidate.src !== candidate.id) {
    keys.add(`src:${candidate.src}`);
  }

  // Same upload often appears as both a content pointer and metadata attachment.
  if (candidate.sourceMessageId) {
    keys.add(
      `msg:${candidate.sourceMessageId}:${candidate.width}x${candidate.height}:${candidate.sizeBytes ?? 0}`,
    );
  }

  return [...keys];
}

function addImage(
  images: ImageAttachment[],
  seen: Set<string>,
  candidate: Omit<ImageAttachment, "id"> & { id?: string },
): void {
  const width = candidate.width ?? 0;
  const height = candidate.height ?? 0;
  if (width <= 0 || height <= 0) return;

  const id = candidate.id ?? candidate.src;
  const dedupeKeys = getImageDedupeKeys({
    id,
    src: candidate.src,
    width,
    height,
    sizeBytes: candidate.sizeBytes,
    sourceMessageId: candidate.sourceMessageId,
  });

  if (dedupeKeys.some((key) => seen.has(key))) return;
  for (const key of dedupeKeys) seen.add(key);

  images.push({
    id,
    src: candidate.src,
    width,
    height,
    sizeBytes: candidate.sizeBytes,
    sourceMessageId: candidate.sourceMessageId,
    sourceMessageIndex: candidate.sourceMessageIndex,
  });
}

function extractImagesFromMessage(
  message: ChatGptMessage,
  images: ImageAttachment[],
  seen: Set<string>,
): void {
  const messageId = message.id;
  const blocks = normalizeContentBlocks(message.content);

  for (const block of blocks) {
    if (block.content_type !== "multimodal_text" || !Array.isArray(block.parts)) {
      continue;
    }

    for (const part of block.parts) {
      if (!isImageAssetPart(part)) continue;

      addImage(images, seen, {
        id: part.asset_pointer as string,
        src: part.asset_pointer as string,
        width: typeof part.width === "number" ? part.width : 0,
        height: typeof part.height === "number" ? part.height : 0,
        sizeBytes: typeof part.size_bytes === "number" ? part.size_bytes : undefined,
        sourceMessageId: messageId,
      });
    }
  }

  const attachments = message.metadata?.attachments ?? [];
  for (const attachment of attachments) {
    const mimeType = attachment.mime_type ?? "";
    if (!mimeType.startsWith("image/")) continue;

    const width = attachment.width ?? 0;
    const height = attachment.height ?? 0;
    if (width <= 0 || height <= 0) continue;

    addImage(images, seen, {
      id: attachment.id ?? attachment.name ?? "",
      src: attachment.id ?? attachment.name ?? "",
      width,
      height,
      sizeBytes: attachment.size,
      sourceMessageId: messageId,
    });
  }
}

function isVisibleConversationMessage(message: ChatGptMessage): boolean {
  const role = message.author?.role;
  if (role !== "user" && role !== "assistant") return false;
  if (message.metadata?.is_visually_hidden_from_conversation) return false;
  return true;
}

export function extractImagesFromAllVisibleMessages(
  mapping: Record<string, MappingNode>,
): ImageAttachment[] {
  const images: ImageAttachment[] = [];
  const seen = new Set<string>();

  for (const node of Object.values(mapping)) {
    const message = node.message;
    if (!message || !isVisibleConversationMessage(message)) continue;
    extractImagesFromMessage(message, images, seen);
  }

  return images;
}

function isTextLikeFile(name: string, mimeType: string): boolean {
  const lowerName = name.toLowerCase();
  if (TEXT_LIKE_MIME_PREFIXES.some((prefix) => mimeType.startsWith(prefix))) {
    return true;
  }
  if (TEXT_LIKE_MIME_TYPES.has(mimeType)) return true;
  for (const ext of TEXT_LIKE_EXTENSIONS) {
    if (lowerName.endsWith(ext)) return true;
  }
  return false;
}

function estimateFileTokens(
  name: string,
  mimeType: string,
  sizeBytes: number,
  fileTokenSize?: number,
): Pick<FileAttachment, "estimatedTokens" | "estimationMethod"> {
  if (mimeType.startsWith("image/")) {
    return { estimatedTokens: 0, estimationMethod: "image-skipped" };
  }

  if (typeof fileTokenSize === "number") {
    return {
      estimatedTokens: fileTokenSize,
      estimationMethod: "provider-token-size",
    };
  }

  if (isTextLikeFile(name, mimeType)) {
    return {
      estimatedTokens: Math.ceil(sizeBytes / 4),
      estimationMethod: "text-size-heuristic",
    };
  }

  return { estimatedTokens: 0, estimationMethod: "unsupported" };
}

function fileAttachmentDedupeKey(attachment: ChatGptAttachment): string {
  if (attachment.id) return attachment.id;

  const name = attachment.name ?? "unknown";
  const size = attachment.size ?? 0;
  const fileTokenSize = attachment.file_token_size ?? 0;
  return `${name}:${size}:${fileTokenSize}`;
}

export function extractFilesFromAllVisibleUserMessages(
  mapping: Record<string, MappingNode>,
): FileAttachment[] {
  const files: FileAttachment[] = [];
  const seen = new Set<string>();

  for (const node of Object.values(mapping)) {
    const message = node.message;
    if (!message) continue;
    if (message.metadata?.is_visually_hidden_from_conversation) continue;
    if (message.author?.role !== "user") continue;

    for (const attachment of message.metadata?.attachments ?? []) {
      const dedupeKey = fileAttachmentDedupeKey(attachment);
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const mimeType = attachment.mime_type ?? "";
      if (mimeType.startsWith("image/")) continue;

      const sizeBytes = attachment.size ?? 0;
      const name = attachment.name ?? "unknown";
      console.log("[ACM FILE]", {
        name,
        sizeBytes,
        mimeType,
        fileTokenSize: attachment.file_token_size,
      });
      const estimate = estimateFileTokens(
        name,
        mimeType,
        sizeBytes,
        attachment.file_token_size,
      );

      if (estimate.estimationMethod === "image-skipped") continue;

      files.push({
        id: attachment.id ?? `${name}:${sizeBytes}`,
        name,
        mimeType,
        sizeBytes,
        sourceMessageId: message.id,
        estimatedTokens: estimate.estimatedTokens,
        estimationMethod: estimate.estimationMethod,
      });
    }
  }

  return files;
}

function extractFilesFromMessage(
  message: ChatGptMessage,
  files: FileAttachment[],
  seen: Set<string>,
): void {
  const attachments = message.metadata?.attachments ?? [];

  for (const attachment of attachments) {
    const mimeType = attachment.mime_type ?? "";
    if (mimeType.startsWith("image/")) continue;

    const id = attachment.id ?? `${attachment.name ?? "file"}:${attachment.size ?? 0}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const sizeBytes = attachment.size ?? 0;
    const name = attachment.name ?? "unknown";
    console.log("[ACM FILE]", {
      name,
      sizeBytes,
      mimeType,
      fileTokenSize: attachment.file_token_size,
    });
    const estimate = estimateFileTokens(
      name,
      mimeType,
      sizeBytes,
      attachment.file_token_size,
    );

    if (estimate.estimationMethod === "image-skipped") continue;

    files.push({
      id,
      name,
      mimeType,
      sizeBytes,
      sourceMessageId: message.id,
      estimatedTokens: estimate.estimatedTokens,
      estimationMethod: estimate.estimationMethod,
    });
  }
}

function extractModelSlug(
  payload: ConversationPayload,
  activePath: MappingNode[],
): string | undefined {
  if (payload.default_model_slug) {
    return payload.default_model_slug;
  }

  for (let index = activePath.length - 1; index >= 0; index -= 1) {
    const metadata = activePath[index].message?.metadata;
    const slug =
      metadata?.resolved_model_slug ??
      metadata?.model_slug ??
      metadata?.default_model_slug;

    if (slug) return slug;
  }

  return undefined;
}

export function buildParsedFromChatGptMessages(
  chatMessages: Iterable<ChatGptMessage>,
): Pick<ParsedConversation, "messages" | "images" | "files"> {
  const messages: ChatMessage[] = [];
  const images: ImageAttachment[] = [];
  const files: FileAttachment[] = [];
  const imageSeen = new Set<string>();
  const fileSeen = new Set<string>();

  for (const message of chatMessages) {
    if (shouldSkipMessage(message)) continue;

    const role = message.author?.role as MessageRole;
    const blocks = normalizeContentBlocks(message.content);
    const text = extractTextFromContentBlocks(blocks);

    if (text) {
      messages.push({ id: message.id, role, content: text });
    }

    extractImagesFromMessage(message, images, imageSeen);
    extractFilesFromMessage(message, files, fileSeen);
  }

  return { messages, images, files };
}

export function parseConversationPayload(
  payload: unknown,
  visibleMessageIds: string[] = [],
): ParsedConversation | null {
  const data = asPayload(payload);
  if (!data?.mapping) return null;

  const conversationId =
    typeof data.conversation_id === "string" ? data.conversation_id : "";

  const activePath = resolveActivePath(data.mapping, visibleMessageIds);
  const parsed = buildParsedFromChatGptMessages(
    activePath
      .map((node) => node.message)
      .filter((message): message is ChatGptMessage => Boolean(message)),
  );

  const globalFiles = extractFilesFromAllVisibleUserMessages(data.mapping);
  const globalImages = extractImagesFromAllVisibleMessages(data.mapping);

  console.log("[ACM PARSED]", {
    activeMessages: parsed.messages.length,
    activePathFiles: parsed.files.length,
    globalFiles: globalFiles.length,
    activePathImages: parsed.images.length,
    globalImages: globalImages.length,
  });

  return {
    conversationId,
    modelSlug: extractModelSlug(data, activePath),
    messages: parsed.messages,
    images: globalImages,
    files: globalFiles,
  };
}
