import type {
  ChatMessage,
  FileAttachment,
  ImageAttachment,
} from "../../shared/types";

export type ProviderId = "chatgpt" | "claude" | "gemini";

export interface ParsedConversation {
  conversationId: string;
  modelSlug?: string;
  modelContextWindow?: number;
  messages: ChatMessage[];
  images: ImageAttachment[];
  files: FileAttachment[];
}
