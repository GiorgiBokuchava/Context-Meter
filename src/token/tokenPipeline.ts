import {
  getContextWindow,
  normalizeModelName,
} from "./modelRegistry";
import { estimateImagesTokens } from "./imageTokenizer";
import { countTokens } from "./tokenizer";
import type {
  ChatMessage,
  ContextStats,
  FileAttachment,
  ImageAttachment,
  TokenBreakdown,
  UsageStatus,
} from "../shared/types";
import { acmDebug } from "../shared/debug";

function getUsageStatus(usagePercent: number): UsageStatus {
  if (usagePercent >= 90) return "critical";
  if (usagePercent >= 70) return "warning";
  return "healthy";
}

let lastPipelineFingerprint = "";
let lastTokenBreakdownCache: TokenBreakdown | null = null;

function getPipelineFingerprint(
  messages: ChatMessage[],
  images: ImageAttachment[],
  files: FileAttachment[],
): string {
  return JSON.stringify({
    m: messages.map((msg) => [
      msg.id,
      msg.role,
      msg.content.length,
      msg.content.slice(0, 80),
    ]),
    i: images.map((img) => img.id),
    f: files.map((f) => [f.id, f.estimatedTokens]),
  });
}

export function resetTokenPipelineCache(): void {
  lastPipelineFingerprint = "";
  lastTokenBreakdownCache = null;
}

export function buildTokenBreakdown(
  messages: ChatMessage[],
  images: ImageAttachment[],
  files: FileAttachment[],
): TokenBreakdown {
  acmDebug("FILE TOKENS", files);

  const conversationText = messages
    .map((message) => `${message.role}: ${message.content}`)
    .join("\n\n");

  const text = countTokens(conversationText);
  const imageTokens = estimateImagesTokens(images);
  const fileTokens = files.reduce((sum, file) => sum + file.estimatedTokens, 0);

  return {
    text,
    images: imageTokens,
    files: fileTokens,
    total: text + imageTokens + fileTokens,
  };
}

export function buildContextStats(
  messages: ChatMessage[],
  images: ImageAttachment[],
  files: FileAttachment[],
  modelName: string,
): ContextStats {
  const normalizedModel = normalizeModelName(modelName) || "Unknown Model";
  
  const fingerprint = getPipelineFingerprint(messages, images, files);
  let tokenBreakdown: TokenBreakdown;

  if (fingerprint === lastPipelineFingerprint && lastTokenBreakdownCache) {
    tokenBreakdown = lastTokenBreakdownCache;
  } else {
    tokenBreakdown = buildTokenBreakdown(messages, images, files);
    lastPipelineFingerprint = fingerprint;
    lastTokenBreakdownCache = tokenBreakdown;
  }

  const tokensUsed = tokenBreakdown.total;
  const contextWindow = getContextWindow(normalizedModel);
  const tokensRemaining = Math.max(0, contextWindow - tokensUsed);
  const usagePercent =
    contextWindow > 0 ? (tokensUsed / contextWindow) * 100 : 0;

  const displayModel =
    normalizedModel && normalizedModel !== "Unknown Model"
      ? normalizedModel
      : "Unknown Model";

  return {
    model: displayModel,
    tokensUsed,
    contextWindow,
    tokensRemaining,
    usagePercent,
    status: getUsageStatus(usagePercent),
    tokenBreakdown,
  };
}
