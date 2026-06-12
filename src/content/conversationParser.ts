import type {
  ChatMessage,
  FileAttachment,
  ImageAttachment,
  MessageRole,
} from "../shared/types";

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
}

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

export interface ParsedConversation {
  conversationId: string;
  modelSlug?: string;
  messages: ChatMessage[];
  images: ImageAttachment[];
  files: FileAttachment[];
}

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

function buildPathFromLeaf(
  mapping: Record<string, MappingNode>,
  leaf: MappingNode,
): MappingNode[] {
  const path: MappingNode[] = [];
  let current: MappingNode | undefined = leaf;

  while (current) {
    path.push(current);
    const parentId: string | null | undefined = current.parent;
    current = parentId ? mapping[parentId] : undefined;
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

function findNodeByMessageId(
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

function findAllAttachments(
  mapping: Record<string, MappingNode>,
): ChatGptAttachment[] {
  const attachments: ChatGptAttachment[] = [];

  for (const node of Object.values(mapping)) {
    const nodeAttachments = node.message?.metadata?.attachments ?? [];
    attachments.push(...nodeAttachments);
  }

  return attachments;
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

function imageDedupeKey(image: {
  id: string;
  src: string;
  width: number;
  height: number;
  sizeBytes?: number;
  name?: string;
}): string {
  return (
    image.id ||
    image.src ||
    `${image.name ?? ""}:${image.width}x${image.height}:${image.sizeBytes ?? 0}`
  );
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
  const image: ImageAttachment = {
    id,
    src: candidate.src,
    width,
    height,
    sizeBytes: candidate.sizeBytes,
    sourceMessageId: candidate.sourceMessageId,
    sourceMessageIndex: candidate.sourceMessageIndex,
  };

  const key = imageDedupeKey({
    id: image.id,
    src: image.src,
    width: image.width,
    height: image.height,
    sizeBytes: image.sizeBytes,
  });

  if (seen.has(key)) return;
  seen.add(key);
  images.push(image);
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
): Pick<FileAttachment, "estimatedTokens" | "estimationMethod"> {
  if (mimeType.startsWith("image/")) {
    return { estimatedTokens: 0, estimationMethod: "image-skipped" };
  }

  if (isTextLikeFile(name, mimeType)) {
    return {
      estimatedTokens: Math.ceil(sizeBytes / 4),
      estimationMethod: "text-size-heuristic",
    };
  }

  return { estimatedTokens: 0, estimationMethod: "unsupported" };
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
    const estimate = estimateFileTokens(name, mimeType, sizeBytes);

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

export function parseConversationPayload(
  payload: unknown,
  visibleMessageIds: string[] = [],
): ParsedConversation | null {
  const data = asPayload(payload);
  if (!data?.mapping) return null;

  const conversationId =
    typeof data.conversation_id === "string" ? data.conversation_id : "";

  const activePath = resolveActivePath(data.mapping, visibleMessageIds);
  const messages: ChatMessage[] = [];
  const images: ImageAttachment[] = [];
  const files: FileAttachment[] = [];
  const imageSeen = new Set<string>();
  const fileSeen = new Set<string>();

  for (const node of activePath) {
    const message = node.message;
    if (!message || shouldSkipMessage(message)) continue;

    const role = message.author?.role as MessageRole;
    const blocks = normalizeContentBlocks(message.content);
    const text = extractTextFromContentBlocks(blocks);

    if (text) {
      messages.push({ role, content: text });
    }

    extractImagesFromMessage(message, images, imageSeen);
    extractFilesFromMessage(message, files, fileSeen);
  }

  // TODO: remove temporary debug logging
  console.log("All attachments in mapping:", findAllAttachments(data.mapping));
  console.log("Attachments on active path:", files);
  console.log("[ACM] parsedConversation.files", files);
  console.log("[ACM] parsedConversation.images", images);
  console.log("[ACM] parsedConversation.messages.length", messages.length);

  return {
    conversationId,
    modelSlug: extractModelSlug(data, activePath),
    messages,
    images,
    files,
  };
}
