export type MessageRole = "user" | "assistant";

export interface ChatMessage {
  id?: string;
  role: MessageRole;
  content: string;
}

export interface ImageAttachment {
  id: string;
  width: number;
  height: number;
  src: string;
  sizeBytes?: number;
  sourceMessageId?: string;
  sourceMessageIndex?: number;
}

export interface FileAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  sourceMessageId?: string;
  estimatedTokens: number;
  estimationMethod:
    | "text-size-heuristic"
    | "unsupported"
    | "image-skipped"
    | "provider-token-size";
}

export interface TokenBreakdown {
  text: number;
  images: number;
  files: number;
  total: number;
}

export type UsageStatus = "healthy" | "warning" | "critical";

export interface ContextStats {
  model: string;
  tokensUsed: number;
  contextWindow: number;
  tokensRemaining: number;
  usagePercent: number;
  status: UsageStatus;
  tokenBreakdown: TokenBreakdown;
}

export interface WidgetState extends ContextStats {
  messageCount: number;
  imageCount: number;
  fileCount: number;
}
