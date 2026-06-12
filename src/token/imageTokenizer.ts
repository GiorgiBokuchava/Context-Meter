import type { ImageAttachment } from "../shared/types";

const TILE_SIZE = 512;
const BASE_TOKENS = 85;
const TOKENS_PER_TILE = 170;

/**
 * Estimates vision tokens using a simplified tile model:
 * tiles = ceil(width / 512) * ceil(height / 512)
 * tokens = 85 + tiles * 170
 *
 * This is an approximation — not exact provider billing or context usage.
 */
export function estimateImageTokens(image: ImageAttachment): number {
  const tilesX = Math.ceil(image.width / TILE_SIZE);
  const tilesY = Math.ceil(image.height / TILE_SIZE);
  const tiles = tilesX * tilesY;
  return BASE_TOKENS + tiles * TOKENS_PER_TILE;
}

export function estimateImagesTokens(images: ImageAttachment[]): number {
  return images.reduce((sum, image) => sum + estimateImageTokens(image), 0);
}
