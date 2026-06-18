import type {
  ChatMessage,
  FileAttachment,
  ImageAttachment,
} from "../../shared/types";

export type ProviderId = "chatgpt" | "claude" | "gemini";

export interface ParsedConversation {
  conversationId: string;
  modelSlug?: string;
  messages: ChatMessage[];
  images: ImageAttachment[];
  files: FileAttachment[];
}
