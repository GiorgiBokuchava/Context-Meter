import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createConversationObserver } from "./observer";
import { loadWidgetSettings } from "../shared/settings";
import {
  parseConversationPayload,
  type ParsedConversation,
} from "./conversationParser";
import { detectImages } from "./imageDetector";
import { detectCurrentModel, setNetworkModelSlug } from "./modelDetector";
import { scrapeMessages } from "./scraper";
import { updateLiveLimitsRegistry } from "../token/modelRegistry";
import { buildContextStats } from "../token/tokenPipeline";
import type {
  ChatMessage,
  FileAttachment,
  ImageAttachment,
  WidgetState,
} from "../shared/types";
import { Widget } from "../ui/Widget";
import widgetStyles from "../ui/Widget.css?inline";

const HOST_ID = "ai-context-meter-root";
const LIMITS_MESSAGE_TYPE = "CONTEXT_METER_LIMITS_DISCOVERED";
const MODEL_MESSAGE_TYPE = "CONTEXT_METER_MODEL_CHANGED";
const CONVERSATION_PAYLOAD_MESSAGE_TYPE = "CONTEXT_METER_CONVERSATION_PAYLOAD";

let reactRoot: Root | null = null;
let lastFingerprint = "";
let lastState: WidgetState | null = null;
let lastChatUrl = location.href;
let parsedConversation: ParsedConversation | null = null;
let rawConversationPayload: unknown | null = null;
let lastVisibleMessageIdsKey = "";

function getConversationIdFromUrl(): string | null {
  const match = location.pathname.match(
    /\/c\/([a-z0-9]{8}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{12})/i,
  );
  return match?.[1] ?? null;
}

function getVisibleMessageIds(): string[] {
  return Array.from(document.querySelectorAll("[data-message-id]"))
    .map((el) => el.getAttribute("data-message-id"))
    .filter((id): id is string => Boolean(id));
}

function visibleMessageIdsKey(ids: string[]): string {
  return ids.join("\0");
}

function clearParsedConversation(): void {
  parsedConversation = null;
  rawConversationPayload = null;
  lastVisibleMessageIdsKey = "";
  lastFingerprint = "";
}

function reparseConversationFromPayload(visibleMessageIds: string[]): void {
  if (!rawConversationPayload) return;

  const parsed = parseConversationPayload(
    rawConversationPayload,
    visibleMessageIds,
  );
  if (!parsed || !isPayloadForCurrentChat(parsed)) return;

  parsedConversation = parsed;
  if (parsed.modelSlug) {
    setNetworkModelSlug(parsed.modelSlug);
  }
}

function checkChatUrlChange(): void {
  if (location.href !== lastChatUrl) {
    lastChatUrl = location.href;
    clearParsedConversation();
  }
}

function isPayloadForCurrentChat(parsed: ParsedConversation): boolean {
  const urlConversationId = getConversationIdFromUrl();
  if (!urlConversationId) return true;
  if (!parsed.conversationId) return true;
  return parsed.conversationId === urlConversationId;
}

function getConversationData(): {
  messages: ChatMessage[];
  images: ImageAttachment[];
  files: FileAttachment[];
} {
  if (parsedConversation) {
    return {
      messages: parsedConversation.messages,
      images: parsedConversation.images,
      files: parsedConversation.files,
    };
  }

  return {
    messages: scrapeMessages(),
    images: detectImages(),
    files: [],
  };
}

function buildFingerprint(
  messages: ChatMessage[],
  images: ImageAttachment[],
  files: FileAttachment[],
): string {
  return JSON.stringify({
    messages: messages.map((message) => [
      message.role,
      message.content.length,
      message.content.slice(0, 80),
    ]),
    images: images.map((image) => [
      image.id,
      image.width,
      image.height,
      image.sizeBytes,
    ]),
    files: files.map((file) => [file.id, file.sizeBytes, file.estimatedTokens]),
  });
}

function mountWidget(): HTMLElement {
  let host = document.getElementById(HOST_ID);

  if (!host) {
    host = document.createElement("div");
    host.id = HOST_ID;
    document.body.appendChild(host);

    const shadow = host.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = widgetStyles;
    shadow.appendChild(style);

    const container = document.createElement("div");
    shadow.appendChild(container);

    reactRoot = createRoot(container);
  }

  return host;
}

function render(state: WidgetState): void {
  mountWidget();
  reactRoot?.render(
    <StrictMode>
      <Widget state={state} />
    </StrictMode>,
  );
}

function computeState(): WidgetState {
  const { messages, images, files } = getConversationData();
  const model = detectCurrentModel();
  const stats = buildContextStats(messages, images, files, model);

  if (parsedConversation) {
    // TODO: remove temporary debug logging
    console.log("[ACM] tokenBreakdown.files", stats.tokenBreakdown.files);
  }

  return {
    ...stats,
    messageCount: messages.length,
    imageCount: images.length,
    fileCount: files.length,
  };
}

function update(force = false): void {
  checkChatUrlChange();

  const visibleMessageIds = getVisibleMessageIds();
  const visibleIdsKey = visibleMessageIdsKey(visibleMessageIds);
  const visibleIdsChanged = visibleIdsKey !== lastVisibleMessageIdsKey;

  if (visibleIdsChanged) {
    lastVisibleMessageIdsKey = visibleIdsKey;
    if (rawConversationPayload) {
      reparseConversationFromPayload(visibleMessageIds);
      force = true;
    }
  }

  const { messages, images, files } = getConversationData();
  const fingerprint = buildFingerprint(messages, images, files);

  if (!force && fingerprint === lastFingerprint && lastState) {
    const model = detectCurrentModel();
    if (model === lastState.model) return;
  }

  lastFingerprint = fingerprint;
  const state = computeState();
  lastState = state;
  render(state);
}

function initModelMessageListener(): void {
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;

    const messageType = event.data?.type;
    if (!messageType) return;

    if (messageType === LIMITS_MESSAGE_TYPE) {
      const liveLimits = event.data.liveLimits;
      if (!liveLimits || typeof liveLimits !== "object") return;

      updateLiveLimitsRegistry(liveLimits as Record<string, number>);
      update(true);
      return;
    }

    if (messageType === CONVERSATION_PAYLOAD_MESSAGE_TYPE) {
      rawConversationPayload = event.data.payload;

      const visibleMessageIds = getVisibleMessageIds();
      lastVisibleMessageIdsKey = visibleMessageIdsKey(visibleMessageIds);

      const parsed = parseConversationPayload(
        event.data.payload,
        visibleMessageIds,
      );
      if (!parsed || !isPayloadForCurrentChat(parsed)) return;

      parsedConversation = parsed;
      if (parsed.modelSlug) {
        setNetworkModelSlug(parsed.modelSlug);
      }
      update(true);
      return;
    }

    if (messageType === MODEL_MESSAGE_TYPE) {
      if (typeof event.data.modelSlug !== "string" || !event.data.modelSlug) {
        return;
      }

      setNetworkModelSlug(event.data.modelSlug);
      update(true);
    }
  });
}

function getCurrentProvider(): string | null {
  if (
    location.hostname.includes("chatgpt.com") ||
    location.hostname.includes("chat.openai.com")
  ) {
    return "chatgpt";
  }
  return null;
}

function init(): void {
  const provider = getCurrentProvider();
  if (!provider) {
    return;
  }

  loadWidgetSettings().then((settings) => {
    if (settings.disabledSites?.includes(provider)) {
      console.debug("[ACM] Widget is disabled for this site in settings");
      return;
    }

    mountWidget();
    initModelMessageListener();
    update();
    createConversationObserver(update);
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
