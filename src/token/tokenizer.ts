import { getEncoding } from "js-tiktoken";

const encoding = getEncoding("cl100k_base");

let cachedText = "";
let cachedTokenCount = 0;

export function countTokens(text: string): number {
  if (!text) return 0;

  if (text === cachedText) {
    return cachedTokenCount;
  }

  cachedText = text;
  cachedTokenCount = encoding.encode(text).length;
  return cachedTokenCount;
}

export function invalidateTokenCache(): void {
  cachedText = "";
  cachedTokenCount = 0;
}

