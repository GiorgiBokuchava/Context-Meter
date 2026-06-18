import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createConversationObserver } from "./observer";
import { loadWidgetSettings } from "../shared/settings";
import {
  applyGeminiConversationData,
  getGeminiParsedConversation,
  hasGeminiConversation,
  resetGeminiConversationState,
} from "./gemini/geminiConversationState";
import {
  detectCurrentModel,
  getModelDetectionSource,
  setNetworkModelSlug,
} from "./modelDetector";
import { scrapeMessages } from "./scraper";
import { detectImages } from "./imageDetector";
import { buildContextStats } from "../token/tokenPipeline";
import { geminiDebug, geminiDebugWarn } from "./gemini/geminiDebug";
import type {
  ChatMessage,
  FileAttachment,
  ImageAttachment,
  WidgetState,
} from "../shared/types";
import { Widget } from "../ui/Widget";
import widgetStyles from "../ui/Widget.css?inline";
import settingsPanelStyles from "../ui/SettingsPanel.css?inline";
import type { ParsedConversation } from "./adapters/types";

const HOST_ID = "ai-context-meter-root";
const MODEL_MESSAGE_TYPE = "CONTEXT_METER_MODEL_CHANGED";
const CONVERSATION_PAYLOAD_MESSAGE_TYPE = "CONTEXT_METER_CONVERSATION_PAYLOAD";
const STREAM_START_MESSAGE_TYPE = "CONTEXT_METER_STREAM_START";
const STREAM_END_MESSAGE_TYPE = "CONTEXT_METER_STREAM_END";
const FORCE_REFRESH_MESSAGE_TYPE = "CONTEXT_METER_FORCE_REFRESH";

let reactRoot: Root | null = null;
let lastFingerprint = "";
let lastState: WidgetState | null = null;
let lastChatUrl = location.href;
let generationActive = false;

type PayloadSource = "full-snapshot" | "partial" | "unknown";

function getConversationIdFromUrl(): string | null {
  const match = location.pathname.match(/\/app\/([a-f0-9]+)/i);
  return match?.[1] ?? null;
}

function clearParsedConversation(): void {
  resetGeminiConversationState();
  lastFingerprint = "";
}

function checkChatUrlChange(): void {
  if (location.href !== lastChatUrl) {
    lastChatUrl = location.href;
    generationActive = false;
    clearParsedConversation();
  }
}

function isPayloadForCurrentChat(parsed: ParsedConversation): boolean {
  const urlConversationId = getConversationIdFromUrl();
  if (!urlConversationId) return true;
  if (!parsed.conversationId || parsed.conversationId === "unknown") return true;
  return parsed.conversationId === urlConversationId;
}

function getConversationData(): {
  messages: ChatMessage[];
  images: ImageAttachment[];
  files: FileAttachment[];
} {
  const parsed = getGeminiParsedConversation();
  if (parsed) {
    return {
      messages: parsed.messages,
      images: parsed.images,
      files: parsed.files,
    };
  }

  return {
    messages: scrapeMessages(),
    images: detectImages(),
    files: [],
  };
}

function getDataSourceLabel(): string {
  if (hasGeminiConversation()) return "hNvQHb";
  return "dom-fallback";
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

  const { messages, images, files } = getConversationData();
  const fingerprint = buildFingerprint(messages, images, files);

  if (!force && fingerprint === lastFingerprint && lastState) {
    const model = detectCurrentModel();
    if (model === lastState.model) return;
  }

  lastFingerprint = fingerprint;
  const state = computeState();
  lastState = state;

  if (force) {
    geminiDebug("widget update", {
      model: state.model,
      detectionSource: getModelDetectionSource(),
      messageCount: state.messageCount,
      tokensUsed: state.tokensUsed,
      dataSource: getDataSourceLabel(),
      generationActive,
    });
  }

  render(state);
}

function applyConversationPayload(
  payload: unknown,
  source: PayloadSource = "unknown",
): void {
  const urlConversationId = getConversationIdFromUrl();
  geminiDebug("authoritative hNvQHb payload received", {
    source,
    urlConversationId,
    payloadIsArray: Array.isArray(payload),
    payloadTopLevelLength: Array.isArray(payload) ? payload.length : null,
  });

  const applied = applyGeminiConversationData(
    payload,
    source,
    urlConversationId,
  );
  if (!applied) {
    geminiDebugWarn("hNvQHb payload rejected — keeping current authoritative state");
    return;
  }

  const parsed = getGeminiParsedConversation();
  if (!parsed) {
    geminiDebugWarn("hNvQHb applied but parsed state is empty");
    return;
  }

  if (parsed) {
    console.log("[ACM GEMINI FULL PARSED CONVERSATION]", {
      conversationId: parsed.conversationId,
      modelSlug: parsed.modelSlug ?? null,
      messageCount: parsed.messages.length,
      imageCount: parsed.images.length,
      fileCount: parsed.files.length,
      messages: parsed.messages.map((message, index) => ({
        index,
        id: message.id ?? null,
        role: message.role,
        charCount: message.content.length,
        content: message.content,
      })),
      images: parsed.images,
      files: parsed.files,
    });
  }

  if (!isPayloadForCurrentChat(parsed)) {
    geminiDebugWarn("hNvQHb payload rejected for current chat", {
      parsedConversationId: parsed.conversationId,
      urlConversationId,
    });
    return;
  }

  generationActive = false;

  geminiDebug("authoritative conversation state updated", {
    conversationId: parsed.conversationId,
    messageCount: parsed.messages.length,
    modelSlug: parsed.modelSlug ?? null,
  });

  if (parsed.modelSlug) {
    setNetworkModelSlug(parsed.modelSlug);
  }
}

function handleStreamStart(): void {
  generationActive = true;
  geminiDebug("generation started — holding last hNvQHb snapshot");
}

function handleStreamEnd(): void {
  generationActive = false;
  geminiDebug("generation finished — hNvQHb replay triggered by interceptor");
}

export function triggerForceRefresh(): void {
  geminiDebug("triggerForceRefresh — dispatching FORCE_REFRESH to main world");
  window.postMessage({ type: FORCE_REFRESH_MESSAGE_TYPE }, window.location.origin);
}

function initMessageListener(): void {
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;

    const messageType = event.data?.type;
    if (!messageType) return;

    if (messageType === CONVERSATION_PAYLOAD_MESSAGE_TYPE) {
      const source = event.data.source as PayloadSource | undefined;
      applyConversationPayload(event.data.payload, source ?? "unknown");
      update(true);
      return;
    }

    if (messageType === STREAM_START_MESSAGE_TYPE) {
      handleStreamStart();
      return;
    }

    if (messageType === STREAM_END_MESSAGE_TYPE) {
      handleStreamEnd();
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

function init(): void {
  loadWidgetSettings().then((settings) => {
    if (settings.disabledSites?.includes("gemini")) {
      console.debug("[ACM] Widget is disabled for Gemini in settings");
      return;
    }

    geminiDebug("content script initialized (isolated world)");

    mountWidget();
    initMessageListener();
    update();
    createConversationObserver(() => {
      if (!hasGeminiConversation()) {
        update();
      }
    });
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
