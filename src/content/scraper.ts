import type { ChatMessage, MessageRole } from "../shared/types";

const MESSAGE_SELECTORS = [
  "[data-message-author-role]",
  "[data-role='user']",
  "[data-role='assistant']",
  "[data-message-author='user']",
  "[data-message-author='assistant']",
];

const CONTENT_SELECTORS = [
  ".markdown",
  ".prose",
  ".whitespace-pre-wrap",
  "[class*='markdown']",
];

function extractText(element: Element): string {
  for (const selector of CONTENT_SELECTORS) {
    const content = element.querySelector(selector);
    if (content?.textContent?.trim()) {
      return content.textContent.trim();
    }
  }
  return element.textContent?.trim() ?? "";
}

function getRole(element: Element): MessageRole | null {
  const roleAttr =
    element.getAttribute("data-message-author-role") ??
    element.getAttribute("data-role") ??
    element.getAttribute("data-message-author");

  if (roleAttr === "user" || roleAttr === "assistant") {
    return roleAttr;
  }

  if (element.classList.contains("user-turn")) return "user";
  if (element.classList.contains("agent-turn")) return "assistant";

  return null;
}

function scrapeByAuthorRole(): ChatMessage[] {
  const elements = document.querySelectorAll(MESSAGE_SELECTORS.join(", "));
  const seen = new Set<Element>();
  const messages: ChatMessage[] = [];

  for (const el of elements) {
    if (seen.has(el)) continue;

    const role = getRole(el);
    if (!role) continue;

    const content = extractText(el);
    if (!content) continue;

    seen.add(el);
    messages.push({ role, content });
  }

  return messages;
}

function scrapeByConversationTurns(): ChatMessage[] {
  const turns = document.querySelectorAll('[data-testid^="conversation-turn-"]');
  if (turns.length === 0) return [];

  const messages: ChatMessage[] = [];

  turns.forEach((turn, index) => {
    const role: MessageRole = index % 2 === 0 ? "user" : "assistant";
    const content = extractText(turn);
    if (content) {
      messages.push({ role, content });
    }
  });

  return messages;
}

function scrapeGeminiTurns(): ChatMessage[] {
  const pairs: Array<{ el: Element; role: MessageRole }> = [
    ...Array.from(document.querySelectorAll("user-query")).map((el) => ({
      el,
      role: "user" as MessageRole,
    })),
    ...Array.from(
      document.querySelectorAll("model-response, .model-response-text"),
    ).map((el) => ({
      el,
      role: "assistant" as MessageRole,
    })),
  ];

  if (pairs.length === 0) return [];

  pairs.sort((a, b) => {
    const position = a.el.compareDocumentPosition(b.el);
    if (position & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if (position & Node.DOCUMENT_POSITION_PRECEDING) return 1;
    return 0;
  });

  const messages: ChatMessage[] = [];
  for (const pair of pairs) {
    const content = extractText(pair.el);
    if (content) {
      messages.push({ role: pair.role, content });
    }
  }

  return messages;
}

function scrapeFromMain(): ChatMessage[] {
  const main = document.querySelector("main");
  if (!main) return [];

  const articles = main.querySelectorAll("article");
  if (articles.length === 0) return [];

  const messages: ChatMessage[] = [];

  articles.forEach((article, index) => {
    const content = extractText(article);
    if (!content) return;

    const role: MessageRole = index % 2 === 0 ? "user" : "assistant";
    messages.push({ role, content });
  });

  return messages;
}

export function scrapeMessages(): ChatMessage[] {
  const strategies = [
    scrapeByAuthorRole,
    scrapeGeminiTurns,
    scrapeByConversationTurns,
    scrapeFromMain,
  ];

  for (const strategy of strategies) {
    const messages = strategy();
    if (messages.length > 0) {
      return messages;
    }
  }

  return [];
}

export function getConversationFingerprint(messages: ChatMessage[]): string {
  return messages
    .map((m) => `${m.role}:${m.content.length}:${m.content.slice(0, 64)}`)
    .join("|");
}

export function getContentFingerprint(
  messages: ChatMessage[],
  imageFingerprint: string,
): string {
  return `${getConversationFingerprint(messages)}::img:${imageFingerprint}`;
}
