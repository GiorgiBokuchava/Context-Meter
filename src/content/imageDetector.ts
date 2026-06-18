import type { ImageAttachment } from "../shared/types";

const MIN_IMAGE_SIDE = 64;
const MIN_IMAGE_AREA = 8_000;

const IGNORE_ANCESTOR_SELECTOR =
  "header, nav, aside, footer, [data-testid*='avatar'], [class*='avatar']";

const IGNORE_IMG_PATTERN = /avatar|icon|logo|favicon|emoji|profile-picture/i;

function getMessageContainers(): Element[] {
  const byAuthorRole = document.querySelectorAll("[data-message-author-role]");
  if (byAuthorRole.length > 0) return Array.from(byAuthorRole);

  const turns = document.querySelectorAll('[data-testid^="conversation-turn-"]');
  if (turns.length > 0) return Array.from(turns);

  const main = document.querySelector("main");
  if (!main) return [];

  const articles = main.querySelectorAll("article");
  if (articles.length > 0) return Array.from(articles);

  return [main];
}

function isIgnoredImage(img: HTMLImageElement): boolean {
  if (img.closest(IGNORE_ANCESTOR_SELECTOR)) return true;
  if (img.getAttribute("aria-hidden") === "true") return true;

  const hints = [
    img.alt,
    img.className,
    img.getAttribute("data-testid") ?? "",
    img.getAttribute("role") ?? "",
  ].join(" ");

  return IGNORE_IMG_PATTERN.test(hints);
}

function getImageDimensions(
  img: HTMLImageElement,
): { width: number; height: number } | null {
  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
    return { width: img.naturalWidth, height: img.naturalHeight };
  }

  const attrWidth = Number.parseInt(img.getAttribute("width") ?? "", 10);
  const attrHeight = Number.parseInt(img.getAttribute("height") ?? "", 10);
  if (attrWidth > 0 && attrHeight > 0) {
    return { width: attrWidth, height: attrHeight };
  }

  const rect = img.getBoundingClientRect();
  const width = Math.round(rect.width);
  const height = Math.round(rect.height);
  if (width > 0 && height > 0) {
    return { width, height };
  }

  return null;
}

function isMeaningfulImage(
  dims: { width: number; height: number },
): boolean {
  return (
    dims.width >= MIN_IMAGE_SIDE &&
    dims.height >= MIN_IMAGE_SIDE &&
    dims.width * dims.height >= MIN_IMAGE_AREA
  );
}

export function detectImages(): ImageAttachment[] {
  const containers = getMessageContainers();
  const seen = new Set<string>();
  const images: ImageAttachment[] = [];

  containers.forEach((container, messageIndex) => {
    container.querySelectorAll("img").forEach((node) => {
      if (!(node instanceof HTMLImageElement)) return;
      if (isIgnoredImage(node)) return;

      const dims = getImageDimensions(node);
      if (!dims || !isMeaningfulImage(dims)) return;

      const src = node.currentSrc || node.src;
      if (!src) return;

      const dedupeKey = `${src}:${dims.width}x${dims.height}`;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);

      images.push({
        id: dedupeKey,
        width: dims.width,
        height: dims.height,
        src,
        sourceMessageIndex: messageIndex,
      });
    });
  });

  return images;
}

export function getImageFingerprint(images: ImageAttachment[]): string {
  return images
    .map((image) => `${image.src}:${image.width}x${image.height}`)
    .join("|");
}
