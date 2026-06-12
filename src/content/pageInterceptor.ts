const MODEL_ENDPOINT = "/backend-api/settings/user_last_used_model_config";
const LIMITS_MESSAGE_TYPE = "CONTEXT_METER_LIMITS_DISCOVERED";
const MODEL_MESSAGE_TYPE = "CONTEXT_METER_MODEL_CHANGED";
const CONVERSATION_PAYLOAD_MESSAGE_TYPE = "CONTEXT_METER_CONVERSATION_PAYLOAD";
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

  function isConversationRoute(requestUrl: string): boolean {
    try {
      const pathname = new URL(requestUrl, window.location.origin).pathname;
      return conversationPathRegex.test(pathname);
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

  function notifyConversationPayload(payload: unknown): void {
    window.postMessage(
      { type: CONVERSATION_PAYLOAD_MESSAGE_TYPE, payload },
      window.location.origin,
    );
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
            notifyConversationPayload(data);
            if (data?.default_model_slug) {
              notifyModelChange(data.default_model_slug);
            }
          })
          .catch(() => {});
      }

      return response;
    });
  };
}

export {};
