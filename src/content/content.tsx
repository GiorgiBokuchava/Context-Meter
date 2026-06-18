import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createConversationObserver } from "./observer";
import { loadWidgetSettings } from "../shared/settings";
import {
  parseConversationPayload,
  type ParsedConversation,
} from "./conversationParser";
import { parseClaudeConversationPayload } from "./adapters/claude";
import type { ProviderId } from "./adapters/types";
import {
  beginStreamTurn,
  initializeFromPayload,
  mergeFullPayload,
  processStreamChunk,
  getCurrentActiveLeafId,
  resetConversationState,
  toPayload,
} from "./conversationState";
import { detectImages } from "./imageDetector";
import {
  clearModelCache,
  clearSelectedModelSlug,
  detectCurrentModel,
  setNetworkModelSlug,
  setConversationModelSlug,
  setSelectedModelSlug,
} from "./modelDetector";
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
const CLAUDE_ORG_MESSAGE_TYPE = "CONTEXT_METER_CLAUDE_ORG_CHANGED";
const CONVERSATION_STREAM_CHUNK_MESSAGE_TYPE =
  "CONTEXT_METER_CONVERSATION_STREAM_CHUNK";
const CONVERSATION_STREAM_RESET_MESSAGE_TYPE =
  "CONTEXT_METER_CONVERSATION_STREAM_RESET";

let reactRoot: Root | null = null;
let lastFingerprint = "";
let lastState: WidgetState | null = null;
let lastConversationId = getConversationIdFromUrl();
let parsedConversation: ParsedConversation | null = null;
let lastVisibleMessageIdsKey = "";
let refetchDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let lastConversationFetchAt = 0;
let latestClaudeOrganizationId: string | null = null;

const CONVERSATION_REFETCH_DEBOUNCE_MS = 800;
const CONVERSATION_REFETCH_MIN_INTERVAL_MS = 2500;

console.debug("[ACM] content script loaded", location.href);

function hasConversationMapping(payload: unknown): boolean {
  return (
    typeof payload === "object" &&
    payload !== null &&
    "mapping" in payload &&
    Boolean((payload as { mapping?: unknown }).mapping)
  );
}

function hasClaudeConversationMessages(payload: unknown): boolean {
  return (
    typeof payload === "object" &&
    payload !== null &&
    Array.isArray((payload as { chat_messages?: unknown }).chat_messages)
  );
}

function getCurrentProvider(): ProviderId | null {
  if (
    location.hostname.includes("chatgpt.com") ||
    location.hostname.includes("chat.openai.com")
  ) {
    return "chatgpt";
  }

  if (location.hostname.includes("claude.ai")) {
    return "claude";
  }

  return null;
}

function getProviderFromMessage(provider: unknown): ProviderId {
  if (provider === "claude" || provider === "chatgpt") return provider;
  return getCurrentProvider() ?? "chatgpt";
}

function getPayloadConversationId(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const conversationId = (payload as { conversation_id?: unknown })
    .conversation_id ?? (payload as { uuid?: unknown }).uuid;
  return typeof conversationId === "string" && conversationId
    ? conversationId
    : null;
}

function getConversationIdFromUrl(): string | null {
  const chatGptMatch = location.pathname.match(
    /\/c\/([a-z0-9]{8}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{12})/i,
  );
  if (chatGptMatch) return chatGptMatch[1];

  const claudeMatch = location.pathname.match(
    /\/chat\/([a-z0-9]{8}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{12})/i,
  );
  return claudeMatch?.[1] ?? null;
}

function getClaudeOrganizationIdFromUrl(): string | null {
  const organizationPathMatch = location.pathname.match(/\/organizations\/([^/]+)/i);
  if (organizationPathMatch?.[1]) return decodeURIComponent(organizationPathMatch[1]);

  const params = new URLSearchParams(location.search);
  const orgFromQuery =
    params.get("orgId") ??
    params.get("org_id") ??
    params.get("organizationId") ??
    params.get("organization_id");

  return orgFromQuery ? decodeURIComponent(orgFromQuery) : null;
}

function getClaudeOrganizationId(): string | null {
  return latestClaudeOrganizationId ?? getClaudeOrganizationIdFromUrl();
}

function getVisibleMessageIds(): string[] {
  return Array.from(document.querySelectorAll("[data-message-id]"))
    .map((element) => element.getAttribute("data-message-id"))
    .filter((id): id is string => Boolean(id));
}

function visibleMessageIdsKey(ids: string[]): string {
  return ids.join("\0");
}

function getParserMessageIds(visibleMessageIds = getVisibleMessageIds()): string[] {
  const activeLeafId = getCurrentActiveLeafId();
  if (!activeLeafId || visibleMessageIds.includes(activeLeafId)) {
    return visibleMessageIds;
  }

  return [...visibleMessageIds, activeLeafId];
}

function getConversationPayloadSnapshot(
  visibleMessageIds: string[] = getVisibleMessageIds(),
): ParsedConversation | null {
  const payload = toPayload();
  if (!payload) return null;

  const parsed = parseConversationPayload(payload, visibleMessageIds);
  if (!parsed) return null;

  if (parsed.modelSlug) {
    setNetworkModelSlug(parsed.modelSlug, "chatgpt");
  }

  return parsed;
}

function logConversationSnapshot(
  label: string,
  parsed: ParsedConversation,
  visibleMessageIds: string[],
  extra: Record<string, unknown> = {},
): void {
  const model =
    parsed.modelSlug ?? detectCurrentModel(getCurrentProvider() ?? "chatgpt");
  const stats = buildContextStats(parsed.messages, parsed.images, parsed.files, model);
  const contentLengths = Object.fromEntries(
    parsed.messages.map((message) => [message.id ?? "", message.content.length]),
  );
  const fileSources = parsed.files.map((file) => [
    file.id,
    file.sourceMessageId ?? null,
  ]);

  console.debug("[ACM]", label, {
    visibleMessageCount: visibleMessageIds.length,
    messageIds: parsed.messages.map((message) => message.id),
    contentLengths,
    fileSources,
    tokenCount: stats.tokensUsed,
    ...extra,
  });
}

function refreshParsedConversation(
  visibleMessageIds: string[] = getVisibleMessageIds(),
  label = "rebuild",
  extra: Record<string, unknown> = {},
): ParsedConversation | null {
  const parsed = getConversationPayloadSnapshot(visibleMessageIds);
  if (!parsed) return null;

  parsedConversation = parsed;
  lastVisibleMessageIdsKey = visibleMessageIdsKey(visibleMessageIds);
  logConversationSnapshot(label, parsed, visibleMessageIds, extra);
  return parsed;
}

function clearParsedConversation(
  provider = getCurrentProvider() ?? "chatgpt",
  clearModelState = false,
): void {
  parsedConversation = null;
  lastVisibleMessageIdsKey = "";
  lastFingerprint = "";
  lastConversationFetchAt = 0;
  lastState = null;
  if (clearModelState) {
    clearModelCache(provider);
  } else {
    clearSelectedModelSlug(provider);
  }
  resetConversationState();
  if (refetchDebounceTimer) {
    clearTimeout(refetchDebounceTimer);
    refetchDebounceTimer = null;
  }
}

function checkChatUrlChange(): void {
  const currentConversationId = getConversationIdFromUrl();
  if (currentConversationId !== lastConversationId) {
    const provider = getCurrentProvider() ?? "chatgpt";
    lastConversationId = currentConversationId;
    clearParsedConversation(provider, true);
    if (provider === "claude" && currentConversationId) {
      scheduleConversationRefetch(true);
    }
  }
}

function isPayloadForCurrentChat(parsed: ParsedConversation): boolean {
  const urlConversationId = getConversationIdFromUrl();
  if (!urlConversationId) return true;
  if (!parsed.conversationId) return true;
  return parsed.conversationId === urlConversationId;
}

function fetchConversationPayload(
  conversationId: string,
): Promise<unknown | null> {
  const provider = getCurrentProvider();
  if (!provider) return Promise.resolve(null);

  if (provider === "claude") {
    const orgId = getClaudeOrganizationId();
    if (!orgId) return Promise.resolve(null);

    const conversationUrl =
      `${location.origin}/api/organizations/${encodeURIComponent(orgId)}` +
      `/chat_conversations/${encodeURIComponent(conversationId)}` +
      "?tree=True&rendering_mode=messages&render_all_tools=true&consistency=strong";

    return fetch(conversationUrl, {
      credentials: "include",
    })
      .then((response) => {
        if (!response.ok) return null;
        return response.json() as Promise<unknown>;
      })
      .then((data) => (hasClaudeConversationMessages(data) ? data : null))
      .catch(() => null);
  }

  return fetch(`${location.origin}/backend-api/conversation/${conversationId}`, {
    credentials: "include",
  })
    .then((response) => {
      if (!response.ok) return null;
      return response.json() as Promise<unknown>;
    })
    .then((data) => (hasConversationMapping(data) ? data : null))
    .catch(() => null);
}

function applyConversationPayload(
  payload: unknown,
  provider: ProviderId = getCurrentProvider() ?? "chatgpt",
  visibleMessageIds = getVisibleMessageIds(),
): boolean {
  if (provider === "claude") {
    if (!hasClaudeConversationMessages(payload)) return false;

    const parsed = parseClaudeConversationPayload(payload);
    if (!parsed) return false;

    const urlConversationId = getConversationIdFromUrl();
    if (
      urlConversationId &&
      parsed.conversationId &&
      parsed.conversationId !== urlConversationId
    ) {
      return false;
    }

    if (parsed.modelSlug) {
      setConversationModelSlug(parsed.modelSlug, "claude");
    }

    parsedConversation = parsed;
    if (parsed.conversationId) {
      lastConversationId = parsed.conversationId;
    }
    lastVisibleMessageIdsKey = visibleMessageIdsKey(visibleMessageIds);
    logConversationSnapshot("claude payload", parsed, visibleMessageIds);
    return true;
  }

  if (!hasConversationMapping(payload)) return false;

  const urlConversationId = getConversationIdFromUrl();
  const payloadConversationId = getPayloadConversationId(payload);
  if (
    urlConversationId &&
    payloadConversationId &&
    payloadConversationId !== urlConversationId
  ) {
    return false;
  }

  if (!toPayload()) {
    initializeFromPayload(payload);
  } else {
    mergeFullPayload(payload);
  }

  const rebuilt = refreshParsedConversation(visibleMessageIds, "full payload merge");
  if (!rebuilt) return false;

  return isPayloadForCurrentChat(rebuilt);
}

function scheduleConversationRefetch(force = false): void {
  const provider = getCurrentProvider();
  if (!provider) return;

  const conversationId = getConversationIdFromUrl();
  if (!conversationId) return;

  if (provider === "claude" && !getClaudeOrganizationId()) {
    return;
  }

  if (refetchDebounceTimer) clearTimeout(refetchDebounceTimer);
  refetchDebounceTimer = setTimeout(() => {
    refetchDebounceTimer = null;

    const now = Date.now();
    if (!force && now - lastConversationFetchAt < CONVERSATION_REFETCH_MIN_INTERVAL_MS) {
      return;
    }
    lastConversationFetchAt = now;

    void fetchConversationPayload(conversationId).then((payload) => {
      if (!payload) return;
      if (applyConversationPayload(payload, provider)) {
        update(true);
      }
    });
  }, CONVERSATION_REFETCH_DEBOUNCE_MS);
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
      message.id,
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
  const provider = getCurrentProvider();
  const needsRefetch = provider === "claude" && !parsedConversation;
  scheduleConversationRefetch(needsRefetch);

  const visibleMessageIds = getVisibleMessageIds();
  const parserMessageIds = getParserMessageIds(visibleMessageIds);
  const visibleIdsKey = visibleMessageIdsKey(visibleMessageIds);
  const visibleIdsChanged = visibleIdsKey !== lastVisibleMessageIdsKey;

  if (toPayload()) {
    const rebuilt = refreshParsedConversation(parserMessageIds);
    if (rebuilt && !isPayloadForCurrentChat(rebuilt)) {
      parsedConversation = null;
    }
    if (visibleIdsChanged) {
      force = true;
    }
  } else if (provider === "chatgpt" && visibleIdsChanged) {
    parsedConversation = null;
    lastVisibleMessageIdsKey = visibleIdsKey;
    force = true;
  }

  const { messages, images, files } = getConversationData();
  const fingerprint = buildFingerprint(messages, images, files);

  if (
    provider === "claude" &&
    !parsedConversation &&
    !toPayload() &&
    lastState &&
    messages.length === 0 &&
    images.length === 0 &&
    files.length === 0
  ) {
    return;
  }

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
      const provider = getProviderFromMessage(event.data.provider);
      if (applyConversationPayload(event.data.payload, provider)) {
        update(true);
      }
      return;
    }

    if (messageType === CONVERSATION_STREAM_RESET_MESSAGE_TYPE) {
      beginStreamTurn(getVisibleMessageIds());
      return;
    }

    if (messageType === CONVERSATION_STREAM_CHUNK_MESSAGE_TYPE) {
      if (typeof event.data.chunk !== "string" || !event.data.chunk.trim()) {
        return;
      }

      console.debug(
        "[ACM] received stream chunk",
        event.data.chunk.slice(0, 120),
      );

      processStreamChunk(event.data.chunk);

      const rebuilt = refreshParsedConversation(
        getParserMessageIds(),
        "stream chunk",
        {
          streamComplete: event.data.chunk.includes("message_stream_complete"),
        },
      );
      if (!rebuilt) return;

      if (rebuilt.modelSlug) {
        setNetworkModelSlug(rebuilt.modelSlug);
      }

      update(true);
      return;
    }

    if (messageType === MODEL_MESSAGE_TYPE) {
      if (typeof event.data.modelSlug !== "string" || !event.data.modelSlug) {
        return;
      }

      if (event.data.provider === "claude") {
        if (event.data.source === "conversation") {
          setConversationModelSlug(event.data.modelSlug, "claude");
        } else if (
          event.data.source === "bootstrap" &&
          !parsedConversation?.modelSlug
        ) {
          setConversationModelSlug(event.data.modelSlug, "claude");
        } else if (event.data.source === "model-selection") {
          setSelectedModelSlug(event.data.modelSlug, "claude");
        }
      } else if (
        event.data.source === "conversation" ||
        event.data.source === "bootstrap"
      ) {
        setNetworkModelSlug(event.data.modelSlug);
      } else {
        setSelectedModelSlug(event.data.modelSlug);
      }
      const state = computeState();
      lastState = state;
      render(state);
      return;
    }

    if (messageType === CLAUDE_ORG_MESSAGE_TYPE) {
      if (event.data.provider !== "claude") return;
      if (typeof event.data.orgId !== "string" || !event.data.orgId) return;

      latestClaudeOrganizationId = event.data.orgId;
      if (!parsedConversation && getConversationIdFromUrl()) {
        scheduleConversationRefetch(true);
      }
    }
  });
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

    window.postMessage(
      { type: "CONTEXT_METER_REQUEST_CACHED_STATE" },
      window.location.origin,
    );

    update();
    createConversationObserver(update);
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
