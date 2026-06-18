import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createConversationObserver } from "./observer";
import { loadWidgetSettings } from "../shared/settings";
import {
  parseConversationPayload,
  type ParsedConversation,
} from "./conversationParser";
import {
  beginStreamTurn,
  hasConversationMapping,
  initializeFromPayload,
  mergeFullPayload,
  processStreamChunk,
  resetConversationState,
  toPayload,
} from "./conversationState";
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
import settingsPanelStyles from "../ui/SettingsPanel.css?inline";

const HOST_ID = "ai-context-meter-root";
const LIMITS_MESSAGE_TYPE = "CONTEXT_METER_LIMITS_DISCOVERED";
const MODEL_MESSAGE_TYPE = "CONTEXT_METER_MODEL_CHANGED";
const CONVERSATION_PAYLOAD_MESSAGE_TYPE = "CONTEXT_METER_CONVERSATION_PAYLOAD";
const STREAM_START_MESSAGE_TYPE = "CONTEXT_METER_STREAM_START";
const STREAM_CHUNK_MESSAGE_TYPE = "CONTEXT_METER_STREAM_CHUNK";
const STREAM_END_MESSAGE_TYPE = "CONTEXT_METER_STREAM_END";

let reactRoot: Root | null = null;
let lastFingerprint = "";
let lastState: WidgetState | null = null;
let lastChatUrl = location.href;
let parsedConversation: ParsedConversation | null = null;
let lastVisibleMessageIdsKey = "";
let hydrationPromise: Promise<boolean> | null = null;

type PayloadSource =
  | "get-conversation"
  | "conversation-init"
  | "mutation"
  | "unknown";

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
  resetConversationState();
  lastVisibleMessageIdsKey = "";
  lastFingerprint = "";
}

function syncParsedConversationFromState(fromPartial = false): boolean {
  const payload = toPayload();
  if (!payload) return false;

  const visibleMessageIds = getVisibleMessageIds();
  const parsed = parseConversationPayload(payload, visibleMessageIds);
  if (!parsed || !isPayloadForCurrentChat(parsed)) return false;

  const previousFiles = parsedConversation?.files ?? [];
  if (fromPartial && previousFiles.length > parsed.files.length) {
    parsed.files = previousFiles;
  }

  const previousImages = parsedConversation?.images ?? [];
  if (fromPartial && previousImages.length > parsed.images.length) {
    parsed.images = previousImages;
  }

  parsedConversation = parsed;
  if (parsed.modelSlug) {
    setNetworkModelSlug(parsed.modelSlug);
  }
  return true;
}

function getPayloadConversationId(payload: unknown): string | null {
  if (
    typeof payload === "object" &&
    payload !== null &&
    typeof (payload as { conversation_id?: unknown }).conversation_id === "string"
  ) {
    return (payload as { conversation_id: string }).conversation_id;
  }
  return null;
}

function getPayloadMappingNodeCount(payload: unknown): number {
  if (typeof payload !== "object" || payload === null) return 0;
  const mapping = (payload as { mapping?: unknown }).mapping;
  if (!mapping || typeof mapping !== "object") return 0;
  return Object.keys(mapping).length;
}

function isFullConversationSnapshot(
  payload: unknown,
  source: PayloadSource = "unknown",
): boolean {
  if (typeof payload !== "object" || payload === null) return false;

  const record = payload as Record<string, unknown>;
  if (!record.mapping || typeof record.mapping !== "object") return false;

  if (source === "get-conversation") return true;

  if ("current_node" in record && record.current_node != null) return true;

  const nodeCount = Object.keys(record.mapping as object).length;
  if (nodeCount >= 3) return true;

  if (source === "conversation-init" && nodeCount >= 2) return true;

  return false;
}

function applyConversationPayload(
  payload: unknown,
  source: PayloadSource = "unknown",
): void {
  const urlConversationId = getConversationIdFromUrl();
  const incomingConversationId = getPayloadConversationId(payload);

  if (
    urlConversationId &&
    incomingConversationId &&
    incomingConversationId !== urlConversationId
  ) {
    return;
  }

  const isFull = isFullConversationSnapshot(payload, source);
  const hasExisting = hasConversationMapping();

  if (hasExisting) {
    mergeFullPayload(payload);
  } else if (isFull) {
    initializeFromPayload(payload);
  } else {
    console.debug("[ACM] ignoring partial payload before full hydration", {
      source,
      nodeCount: getPayloadMappingNodeCount(payload),
    });
    return;
  }

  syncParsedConversationFromState(false);
}

async function hydrateCurrentConversation(): Promise<boolean> {
  const id = getConversationIdFromUrl();
  if (!id) return false;

  if (hydrationPromise) return hydrationPromise;

  hydrationPromise = (async () => {
    try {
      const res = await fetch(`/backend-api/conversation/${id}`);
      if (!res.ok) return false;

      const payload = await res.json();
      initializeFromPayload(payload);
      syncParsedConversationFromState(false);
      update(true);
      return true;
    } catch {
      return false;
    } finally {
      hydrationPromise = null;
    }
  })();

  return hydrationPromise;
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
    style.textContent = widgetStyles + settingsPanelStyles;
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
    if (toPayload()) {
      syncParsedConversationFromState(true);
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
      const source = event.data.source as PayloadSource | undefined;
      applyConversationPayload(event.data.payload, source ?? "unknown");
      update(true);
      return;
    }

    if (messageType === STREAM_START_MESSAGE_TYPE) {
      beginStreamTurn(getVisibleMessageIds());
      return;
    }

    if (messageType === STREAM_CHUNK_MESSAGE_TYPE) {
      if (typeof event.data.chunk !== "string" || !event.data.chunk.trim()) {
        return;
      }

      processStreamChunk(event.data.chunk);
      syncParsedConversationFromState(true);
      update(true);
      return;
    }

    if (messageType === STREAM_END_MESSAGE_TYPE) {
      void hydrateCurrentConversation();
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
