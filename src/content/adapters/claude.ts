import { countTokens } from "../../token/tokenizer";
import type {
  ChatMessage,
  FileAttachment,
  ImageAttachment,
  MessageRole,
} from "../../shared/types";
import type { ParsedConversation } from "./types";

interface ClaudeContentBlock {
  type?: string;
  text?: string;
}

interface ClaudeAsset {
  image_width?: number;
  image_height?: number;
  width?: number;
  height?: number;
  url?: string;
  id?: string;
}

interface ClaudeAttachment {
  id?: string;
  file_name?: string;
  name?: string;
  mime_type?: string;
  media_type?: string;
  size_bytes?: number;
  extracted_content?: string;
  thumbnail_asset?: ClaudeAsset;
  preview_asset?: ClaudeAsset;
}

interface ClaudeFile extends ClaudeAttachment {
  file?: ClaudeAttachment;
  blob?: ClaudeAttachment;
  blobs?: ClaudeAttachment[];
}

interface ClaudeMessage {
  uuid?: string;
  sender?: "human" | "assistant" | string;
  index?: number;
  content?: ClaudeContentBlock[];
  attachments?: ClaudeAttachment[];
  files?: ClaudeFile[];
  parent_message_uuid?: string | null;
}

interface ClaudeConversationPayload {
  uuid?: string;
  model?: string;
  current_leaf_message_uuid?: string;
  chat_messages?: ClaudeMessage[];
}

function resolveClaudeActivePath(
  data: ClaudeConversationPayload,
): ClaudeMessage[] | null {
  const leafId = data.current_leaf_message_uuid;
  const allMessages = data.chat_messages ?? [];
  if (!leafId || allMessages.length === 0) return null;

  const byId = new Map<string, ClaudeMessage>();
  for (const message of allMessages) {
    if (!message.uuid) continue;
    byId.set(message.uuid, message);
  }

  if (!byId.has(leafId)) return null;

  const path: ClaudeMessage[] = [];
  const seen = new Set<string>();
  let cursor: string | null = leafId;

  while (cursor) {
    if (seen.has(cursor)) break;
    seen.add(cursor);

    const node = byId.get(cursor);
    if (!node) break;
    path.push(node);

    cursor = node.parent_message_uuid ?? null;
  }

  if (path.length === 0) return null;

  return path.reverse();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asPayload(payload: unknown): ClaudeConversationPayload | null {
  if (!isRecord(payload) || !Array.isArray(payload.chat_messages)) {
    return null;
  }

  return payload as ClaudeConversationPayload;
}

function toRole(sender: string | undefined): MessageRole | null {
  if (sender === "human") return "user";
  if (sender === "assistant") return "assistant";
  return null;
}

function extractText(blocks: ClaudeContentBlock[] | undefined): string {
  if (!Array.isArray(blocks)) return "";

  return blocks
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text?.trim() ?? "")
    .filter(Boolean)
    .join("\n")
    .trim();
}

function estimateExtractedContentTokens(content: string): number {
  try {
    return countTokens(content);
  } catch {
    return Math.ceil(content.length / 4);
  }
}

function getName(file: ClaudeAttachment): string {
  return file.file_name ?? file.name ?? "unknown";
}

function getMimeType(file: ClaudeAttachment): string {
  return file.mime_type ?? file.media_type ?? "";
}

function getSizeBytes(file: ClaudeAttachment): number {
  return typeof file.size_bytes === "number" ? file.size_bytes : 0;
}

function getImageAsset(file: ClaudeAttachment): ClaudeAsset | undefined {
  return file.thumbnail_asset ?? file.preview_asset;
}

function getAssetWidth(asset: ClaudeAsset | undefined): number {
  return asset?.image_width ?? asset?.width ?? 0;
}

function getAssetHeight(asset: ClaudeAsset | undefined): number {
  return asset?.image_height ?? asset?.height ?? 0;
}

function addImageFromFile(
  file: ClaudeAttachment,
  images: ImageAttachment[],
  seen: Set<string>,
  sourceMessageId: string | undefined,
  sourceMessageIndex: number | undefined,
): void {
  const asset = getImageAsset(file);
  const width = getAssetWidth(asset);
  const height = getAssetHeight(asset);
  if (width <= 0 || height <= 0) return;

  const id =
    file.id ??
    asset?.id ??
    asset?.url ??
    `${getName(file)}:${width}x${height}:${getSizeBytes(file)}`;
  if (seen.has(id)) return;
  seen.add(id);

  images.push({
    id,
    src: asset?.url ?? id,
    width,
    height,
    sizeBytes: getSizeBytes(file),
    sourceMessageId,
    sourceMessageIndex,
  });
}

function addExtractedContentFile(
  attachment: ClaudeAttachment,
  files: FileAttachment[],
  seen: Set<string>,
  sourceMessageId: string | undefined,
): void {
  const mimeType = getMimeType(attachment);
  if (mimeType.startsWith("image/")) return;

  const extractedContent = attachment.extracted_content;
  const sizeBytes = getSizeBytes(attachment);
  const hasExtractedContent =
    typeof extractedContent === "string" && extractedContent.trim().length > 0;

  if (!hasExtractedContent && sizeBytes <= 0) return;

  const id =
    attachment.id ??
    (hasExtractedContent
      ? `${getName(attachment)}:${sizeBytes}:${extractedContent!.length}`
      : `${getName(attachment)}:${sizeBytes}`);
  if (seen.has(id)) return;
  seen.add(id);

  if (hasExtractedContent) {
    files.push({
      id,
      name: getName(attachment),
      mimeType,
      sizeBytes,
      sourceMessageId,
      estimatedTokens: estimateExtractedContentTokens(extractedContent!),
      estimationMethod: "provider-token-size",
    });
  } else {
    files.push({
      id,
      name: getName(attachment),
      mimeType,
      sizeBytes,
      sourceMessageId,
      estimatedTokens: Math.ceil(sizeBytes / 4),
      estimationMethod: "text-size-heuristic",
    });
  }
}

function flattenClaudeFiles(files: ClaudeFile[] | undefined): ClaudeAttachment[] {
  if (!Array.isArray(files)) return [];

  const flattened: ClaudeAttachment[] = [];
  for (const file of files) {
    flattened.push(file);
    if (file.file) flattened.push(file.file);
    if (file.blob) flattened.push(file.blob);
    if (Array.isArray(file.blobs)) flattened.push(...file.blobs);
  }

  return flattened;
}

export function parseClaudeConversationPayload(
  payload: unknown,
): ParsedConversation | null {
  const data = asPayload(payload);
  if (!data) return null;

  const messages: ChatMessage[] = [];
  const images: ImageAttachment[] = [];
  const files: FileAttachment[] = [];
  const imageSeen = new Set<string>();
  const fileSeen = new Set<string>();

  const sortedMessages = [...(data.chat_messages ?? [])].sort(
    (a, b) => (a.index ?? 0) - (b.index ?? 0),
  );
  const activePathMessages = resolveClaudeActivePath(data);
  const sourceMessages = activePathMessages ?? sortedMessages;

  for (const message of sourceMessages) {
    const role = toRole(message.sender);
    if (!role) continue;

    const text = extractText(message.content);
    if (text) {
      messages.push({
        id: message.uuid,
        role,
        content: text,
      });
    }

    for (const attachment of message.attachments ?? []) {
      addExtractedContentFile(
        attachment,
        files,
        fileSeen,
        message.uuid,
      );
      addImageFromFile(
        attachment,
        images,
        imageSeen,
        message.uuid,
        message.index,
      );
    }

    for (const file of flattenClaudeFiles(message.files)) {
      addImageFromFile(
        file,
        images,
        imageSeen,
        message.uuid,
        message.index,
      );
      addExtractedContentFile(file, files, fileSeen, message.uuid);
    }
  }

  return {
    conversationId: data.uuid ?? "",
    modelSlug: data.model,
    messages,
    images,
    files,
  };
}
