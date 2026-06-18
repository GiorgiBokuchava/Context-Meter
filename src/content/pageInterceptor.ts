const MODEL_ENDPOINT = "/backend-api/settings/user_last_used_model_config";
const LIMITS_MESSAGE_TYPE = "CONTEXT_METER_LIMITS_DISCOVERED";
const MODEL_MESSAGE_TYPE = "CONTEXT_METER_MODEL_CHANGED";
const CONVERSATION_PAYLOAD_MESSAGE_TYPE = "CONTEXT_METER_CONVERSATION_PAYLOAD";
const STREAM_START_MESSAGE_TYPE = "CONTEXT_METER_STREAM_START";
const STREAM_CHUNK_MESSAGE_TYPE = "CONTEXT_METER_STREAM_CHUNK";
const STREAM_END_MESSAGE_TYPE = "CONTEXT_METER_STREAM_END";
const PATCH_FLAG = "__contextMeterFetchPatched";

interface ModelsApiEntry {
  slug?: string;
  max_tokens?: number;
}

declare global {
  interface Window {
    [PATCH_FLAG]?: boolean;
  }
}

if (!window[PATCH_FLAG]) {
  window[PATCH_FLAG] = true;

  const conversationPathRegex =
    /\/backend-api\/conversation\/[a-z0-9]{8}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{12}$/i;

  const conversationMutationPathRegex =
    /\/backend-api\/(?:f\/)?conversation(?:\/|$)/i;

  function isConversationRoute(requestUrl: string): boolean {
    try {
      const pathname = new URL(requestUrl, window.location.origin).pathname;
      return conversationPathRegex.test(pathname);
    } catch {
      return false;
    }
  }

  function getRequestMethod(
    input: RequestInfo | URL,
    init?: RequestInit,
  ): string {
    if (init?.method) return init.method.toUpperCase();
    if (input instanceof Request) return input.method.toUpperCase();
    return "GET";
  }

  function isConversationMutationRequest(
    requestUrl: string,
    method: string,
  ): boolean {
    if (method === "GET" || method === "HEAD") return false;

    try {
      const pathname = new URL(requestUrl, window.location.origin).pathname;
      if (conversationPathRegex.test(pathname)) return false;
      return conversationMutationPathRegex.test(pathname);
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

  function notifyModelChange(modelSlug: string): void {
    window.postMessage(
      { type: MODEL_MESSAGE_TYPE, modelSlug },
      window.location.origin,
    );
  }

  function notifyConversationPayload(
    payload: unknown,
    source: "get-conversation" | "conversation-init" | "mutation",
  ): void {
    window.postMessage(
      { type: CONVERSATION_PAYLOAD_MESSAGE_TYPE, payload, source },
      window.location.origin,
    );
  }

  async function consumeConversationStream(response: Response): Promise<void> {
    if (!response.body) return;

    window.postMessage(
      { type: STREAM_START_MESSAGE_TYPE },
      window.location.origin,
    );

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          const block = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          if (block.trim()) {
            window.postMessage(
              { type: STREAM_CHUNK_MESSAGE_TYPE, chunk: block },
              window.location.origin,
            );
          }
          boundary = buffer.indexOf("\n\n");
        }
      }

      if (buffer.trim()) {
        window.postMessage(
          { type: STREAM_CHUNK_MESSAGE_TYPE, chunk: buffer },
          window.location.origin,
        );
      }
    } catch {
      // Ignore stream read errors.
    } finally {
      window.postMessage(
        { type: STREAM_END_MESSAGE_TYPE },
        window.location.origin,
      );
    }
  }

  const originalFetch = window.fetch.bind(window);

  window.fetch = function (
    ...args: Parameters<typeof fetch>
  ): ReturnType<typeof fetch> {
    const input = args[0];
    const init = args[1];
    const requestUrl =
      typeof input === "string"
        ? input
        : input instanceof Request
          ? input.url
          : input && typeof input === "object" && "url" in input
            ? String(input.url)
            : "";
    const method = getRequestMethod(input, init);

    return originalFetch(...args).then((response) => {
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
        if (modelSlug) notifyModelChange(modelSlug);
      }

      const isInitRoute = requestUrl.includes("/backend-api/conversation/init");

      if (isInitRoute || isConversationRoute(requestUrl)) {
        response
          .clone()
          .json()
          .then((data: { default_model_slug?: string }) => {
            notifyConversationPayload(
              data,
              isInitRoute ? "conversation-init" : "get-conversation",
            );
            if (data?.default_model_slug) {
              notifyModelChange(data.default_model_slug);
            }
          })
          .catch(() => {});
      }

      if (isConversationMutationRequest(requestUrl, method)) {
        const contentType = response.headers.get("content-type") ?? "";

        if (contentType.includes("text/event-stream")) {
          void consumeConversationStream(response.clone());
        } else if (contentType.includes("application/json")) {
          response
            .clone()
            .json()
            .then((data) => {
              if (data && typeof data === "object" && "mapping" in data) {
                notifyConversationPayload(data, "mutation");
              }
            })
            .catch(() => {});
        }
      }

      return response;
    });
  };
}

export {};
