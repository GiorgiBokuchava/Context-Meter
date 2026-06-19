import { acmDebug } from "../shared/debug";

const MODEL_ENDPOINT = "/backend-api/settings/user_last_used_model_config";
const LIMITS_MESSAGE_TYPE = "CONTEXT_METER_LIMITS_DISCOVERED";
const MODEL_MESSAGE_TYPE = "CONTEXT_METER_MODEL_CHANGED";
const CONVERSATION_PAYLOAD_MESSAGE_TYPE = "CONTEXT_METER_CONVERSATION_PAYLOAD";
const CLAUDE_ORG_MESSAGE_TYPE = "CONTEXT_METER_CLAUDE_ORG_CHANGED";
const CONVERSATION_STREAM_CHUNK_MESSAGE_TYPE =
  "CONTEXT_METER_CONVERSATION_STREAM_CHUNK";
const CONVERSATION_STREAM_RESET_MESSAGE_TYPE =
  "CONTEXT_METER_CONVERSATION_STREAM_RESET";
const STREAM_CONVERSATION_ENDPOINT = "/backend-api/f/conversation";
const PATCH_FLAG = "__contextMeterFetchPatched";

type ProviderId = "chatgpt" | "claude";

acmDebug("page interceptor loaded", { href: location.href });

interface ModelsApiEntry {
  slug?: string;
  max_tokens?: number;
}

interface ClaudeModelEntry {
  id?: string;
  model?: string;
  slug?: string;
  name?: string;
  max_tokens?: number;
  max_input_tokens?: number;
  context_window?: number;
  context_window_tokens?: number;
  max_context_tokens?: number;
}

declare global {
  interface Window {
    [PATCH_FLAG]?: boolean;
  }
}

if (!window[PATCH_FLAG]) {
  window[PATCH_FLAG] = true;

  let cachedOrgId: string | null = null;
  let cachedLiveLimits: Record<string, number> | null = null;
  let cachedBootstrapModel: { modelSlug: string; provider: ProviderId; source: string } | null = null;
  let cachedConversationPayload: { payload: unknown; provider: ProviderId } | null = null;

  function isConversationApiUrl(requestUrl: string): boolean {
    try {
      const pathname = new URL(requestUrl, window.location.origin).pathname;
      if (pathname === "/backend-api/conversation") return true;
      if (!pathname.startsWith("/backend-api/conversation/")) return false;
      if (pathname.endsWith("/stream")) return false;
      return true;
    } catch {
      return false;
    }
  }

  function isClaudeBootstrapUrl(requestUrl: string): boolean {
    try {
      const pathname = new URL(requestUrl, window.location.origin).pathname;
      return /^\/edge-api\/bootstrap\/[^/]+\/app_start$/.test(pathname);
    } catch {
      return false;
    }
  }

  function isClaudeConversationApiUrl(requestUrl: string): boolean {
    try {
      const pathname = new URL(requestUrl, window.location.origin).pathname;
      return /^\/api\/organizations\/[^/]+\/chat_conversations\/[^/]+$/.test(
        pathname,
      );
    } catch {
      return false;
    }
  }

  function parseModelSlugFromUrl(url: string): string | null {
    try {
      const parsed = new URL(url, window.location.origin);
      const fromQuery = parsed.searchParams.get("model_slug");
      if (fromQuery) return fromQuery;

      const match = parsed.pathname.match(
        /user_last_used_model_config\/([^/?]+)/,
      );
      if (match) return decodeURIComponent(match[1]);
    } catch {
      // Ignore malformed URLs.
    }
    return null;
  }

  function notifyModelChange(
    modelSlug: string,
    provider: ProviderId = "chatgpt",
    source = "model-selection",
  ): void {
    if (source === "bootstrap") {
      cachedBootstrapModel = { modelSlug, provider, source };
    }
    window.postMessage(
      { type: MODEL_MESSAGE_TYPE, provider, modelSlug, source },
      window.location.origin,
    );
  }

  function notifyConversationPayload(
    payload: unknown,
    provider: ProviderId = "chatgpt",
  ): void {
    cachedConversationPayload = { payload, provider };
    window.postMessage(
      { type: CONVERSATION_PAYLOAD_MESSAGE_TYPE, provider, payload },
      window.location.origin,
    );
  }

  function notifyClaudeOrganizationId(orgId: string): void {
    if (!orgId) return;
    cachedOrgId = orgId;

    window.postMessage(
      {
        type: CLAUDE_ORG_MESSAGE_TYPE,
        provider: "claude",
        orgId,
      },
      window.location.origin,
    );
  }

  function extractClaudeOrganizationIdFromUrl(requestUrl: string): string | null {
    try {
      const pathname = new URL(requestUrl, window.location.origin).pathname;
      const bootstrapMatch = pathname.match(/^\/edge-api\/bootstrap\/([^/]+)\/app_start$/);
      if (bootstrapMatch?.[1]) {
        return decodeURIComponent(bootstrapMatch[1]);
      }

      const conversationMatch = pathname.match(
        /^\/api\/organizations\/([^/]+)\/chat_conversations\/[^/]+$/,
      );
      if (conversationMatch?.[1]) {
        return decodeURIComponent(conversationMatch[1]);
      }
    } catch {
      // Ignore malformed URLs.
    }

    return null;
  }

  function notifyConversationPayloadIfPresent(payload: unknown): void {
    if (
      !payload ||
      typeof payload !== "object" ||
      !("mapping" in payload) ||
      !(payload as { mapping?: unknown }).mapping
    ) {
      return;
    }

    notifyConversationPayload(payload, "chatgpt");
    const modelSlug = (payload as { default_model_slug?: string })
      .default_model_slug;
    if (modelSlug) notifyModelChange(modelSlug, "chatgpt", "conversation");
  }

  function getClaudeModelLimit(model: ClaudeModelEntry): number | null {
    const limit =
      model.max_tokens ??
      model.max_input_tokens ??
      model.context_window ??
      model.context_window_tokens ??
      model.max_context_tokens;
    return typeof limit === "number" ? limit : null;
  }

  function getClaudeModelSlug(model: ClaudeModelEntry): string | null {
    return model.model ?? model.slug ?? model.id ?? model.name ?? null;
  }

  function extractClaudeLiveLimits(payload: unknown): Record<string, number> {
    const models = (payload as {
      claude_ai_available_models?: { models?: ClaudeModelEntry[] };
    })?.claude_ai_available_models?.models;

    const liveLimits: Record<string, number> = {};
    if (!Array.isArray(models)) return liveLimits;

    for (const model of models) {
      const slug = getClaudeModelSlug(model);
      const limit = getClaudeModelLimit(model);
      if (slug && limit !== null) {
        liveLimits[slug] = limit;
      }
    }

    return liveLimits;
  }

  function findClaudeModelString(value: unknown): string | null {
    if (typeof value === "string" && value.toLowerCase().includes("claude")) {
      return value;
    }

    if (!value || typeof value !== "object") return null;

    const record = value as Record<string, unknown>;
    for (const key of [
      "model",
      "model_id",
      "modelId",
      "selected_model",
      "selected_model_id",
      "selectedModel",
      "selectedModelId",
      "current_model",
      "current_model_id",
    ]) {
      const found = findClaudeModelString(record[key]);
      if (found) return found;
    }

    return null;
  }

  function extractClaudeCurrentModel(payload: unknown): string | null {
    const selectorState = (payload as { model_selector_state?: unknown })
      ?.model_selector_state;
    if (!Array.isArray(selectorState)) return null;

    const chatState = selectorState.find(
      (item) =>
        item &&
        typeof item === "object" &&
        (item as { id?: unknown }).id === "chat",
    );

    return findClaudeModelString(chatState);
  }

  function notifyClaudeBootstrap(payload: unknown): void {
    const liveLimits = extractClaudeLiveLimits(payload);
    if (Object.keys(liveLimits).length > 0) {
      cachedLiveLimits = liveLimits;
      window.postMessage(
        { type: LIMITS_MESSAGE_TYPE, liveLimits },
        window.location.origin,
      );
    }

    const modelSlug = extractClaudeCurrentModel(payload);
    if (modelSlug) notifyModelChange(modelSlug, "claude", "bootstrap");
  }

  function notifyClaudeConversationPayloadIfPresent(payload: unknown): void {
    if (
      !payload ||
      typeof payload !== "object" ||
      !Array.isArray((payload as { chat_messages?: unknown }).chat_messages)
    ) {
      return;
    }

    notifyConversationPayload(payload, "claude");
    const modelSlug = (payload as { model?: unknown }).model;
    if (typeof modelSlug === "string" && modelSlug) {
      notifyModelChange(modelSlug, "claude", "conversation");
    }
  }

  function extractCompleteSseBlocks(buffer: string): {
    blocks: string[];
    remainder: string;
  } {
    const blocks: string[] = [];
    const pattern = /\r?\n\r?\n/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = pattern.exec(buffer)) !== null) {
      const block = buffer.slice(lastIndex, match.index);
      if (block.trim()) blocks.push(block);
      lastIndex = match.index + match[0].length;
    }

    return {
      blocks,
      remainder: buffer.slice(lastIndex),
    };
  }

  async function pumpConversationStream(response: Response): Promise<void> {
    const reader = response.clone().body?.getReader();
    if (!reader) return;

    acmDebug("intercepted /backend-api/f/conversation");

    window.postMessage(
      { type: CONVERSATION_STREAM_RESET_MESSAGE_TYPE },
      window.location.origin,
    );

    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        const { blocks, remainder } = extractCompleteSseBlocks(buffer);
        buffer = remainder;

        for (const block of blocks) {
          acmDebug("posting stream chunk", { preview: block.slice(0, 120) });
          window.postMessage(
            {
              type: CONVERSATION_STREAM_CHUNK_MESSAGE_TYPE,
              chunk: block,
            },
            window.location.origin,
          );
        }
      }

      buffer += decoder.decode();

      const { blocks, remainder } = extractCompleteSseBlocks(buffer);
      const tail = remainder.trim() ? remainder : "";

      for (const block of blocks) {
        acmDebug("posting stream chunk", { preview: block.slice(0, 120) });
        window.postMessage(
          {
            type: CONVERSATION_STREAM_CHUNK_MESSAGE_TYPE,
            chunk: block,
          },
          window.location.origin,
        );
      }

      if (tail) {
        acmDebug("posting stream chunk tail", { preview: tail.slice(0, 120) });
        window.postMessage(
          {
            type: CONVERSATION_STREAM_CHUNK_MESSAGE_TYPE,
            chunk: tail,
          },
          window.location.origin,
        );
      }
    } catch {
      // Ignore stream read failures.
    }
  }

  const originalFetch = window.fetch.bind(window);

  window.fetch = function (...args: Parameters<typeof fetch>) {
    const input = args[0];
    const requestUrl =
      typeof input === "string"
        ? input
        : input instanceof Request
          ? input.url
          : input && typeof input === "object" && "url" in input
            ? String(input.url)
            : "";

    let method = "GET";
    if (input instanceof Request) {
      method = input.method || "GET";
    } else if (args[1] && typeof args[1] === "object" && "method" in args[1]) {
      method = String(args[1].method) || "GET";
    }
    method = method.toUpperCase();

    return originalFetch(...args).then((response) => {
      const claudeOrgId = extractClaudeOrganizationIdFromUrl(requestUrl);
      if (claudeOrgId) {
        notifyClaudeOrganizationId(claudeOrgId);
      }

      if (!response.ok) return response;

      if (requestUrl.includes("/backend-api/models")) {
        response
          .clone()
          .json()
          .then((data: { models?: ModelsApiEntry[] }) => {
            if (data && Array.isArray(data.models)) {
              const liveLimits: Record<string, number> = {};
              data.models.forEach((model) => {
                if (model?.slug && typeof model.max_tokens === "number") {
                  liveLimits[model.slug] = model.max_tokens;
                }
              });
              cachedLiveLimits = liveLimits;
              window.postMessage(
                { type: LIMITS_MESSAGE_TYPE, liveLimits },
                window.location.origin,
              );
            }
          })
          .catch(() => {});
      }

      if (requestUrl.includes(MODEL_ENDPOINT)) {
        const modelSlug = parseModelSlugFromUrl(requestUrl);
        if (modelSlug) notifyModelChange(modelSlug, "chatgpt", "model-selection");
      }

      if (method === "GET" && isConversationApiUrl(requestUrl)) {
        response
          .clone()
          .json()
          .then((data: unknown) => notifyConversationPayloadIfPresent(data))
          .catch(() => {});
      }

      if (isClaudeBootstrapUrl(requestUrl)) {
        response
          .clone()
          .json()
          .then((data: unknown) => notifyClaudeBootstrap(data))
          .catch(() => {});
      }

      if (method === "GET" && isClaudeConversationApiUrl(requestUrl)) {
        response
          .clone()
          .json()
          .then((data: unknown) =>
            notifyClaudeConversationPayloadIfPresent(data),
          )
          .catch(() => {});
      }

      if (requestUrl.includes(STREAM_CONVERSATION_ENDPOINT)) {
        void pumpConversationStream(response);
      }

      return response;
    });
  };

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;

    if (event.data?.type === "CONTEXT_METER_REQUEST_CACHED_STATE") {
      if (cachedOrgId) {
        window.postMessage(
          {
            type: CLAUDE_ORG_MESSAGE_TYPE,
            provider: "claude",
            orgId: cachedOrgId,
          },
          window.location.origin,
        );
      }
      if (cachedLiveLimits) {
        window.postMessage(
          { type: LIMITS_MESSAGE_TYPE, liveLimits: cachedLiveLimits },
          window.location.origin,
        );
      }
      if (cachedBootstrapModel) {
        window.postMessage(
          {
            type: MODEL_MESSAGE_TYPE,
            provider: cachedBootstrapModel.provider,
            modelSlug: cachedBootstrapModel.modelSlug,
            source: cachedBootstrapModel.source,
          },
          window.location.origin,
        );
      }
      if (cachedConversationPayload) {
        window.postMessage(
          {
            type: CONVERSATION_PAYLOAD_MESSAGE_TYPE,
            provider: cachedConversationPayload.provider,
            payload: cachedConversationPayload.payload,
          },
          window.location.origin,
        );
      }
    }
  });
}

export {};
