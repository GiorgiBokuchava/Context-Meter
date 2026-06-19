console.log("[ACM GEMINI] interceptor loaded");

import {
  parseBatchExecuteResponseWithDiagnostics,
} from "./gemini/geminiBatchParser";
import {
  extractModelSlug,
  isFullGeminiConversationSnapshot,
  isGeminiConversationPayload,
  parseGeminiConversationPayload,
} from "./gemini/geminiConversationParser";
import { extractGeminiModelLimits } from "./gemini/geminiContextWindowParser";
import { geminiDebug, geminiDebugWarn } from "./gemini/geminiDebug";

const CONVERSATION_PAYLOAD_MESSAGE_TYPE = "CONTEXT_METER_CONVERSATION_PAYLOAD";
const MODEL_MESSAGE_TYPE = "CONTEXT_METER_MODEL_CHANGED";
const LIMITS_MESSAGE_TYPE = "CONTEXT_METER_LIMITS_DISCOVERED";
const STREAM_START_MESSAGE_TYPE = "CONTEXT_METER_STREAM_START";
const STREAM_END_MESSAGE_TYPE = "CONTEXT_METER_STREAM_END";
const FORCE_REFRESH_MESSAGE_TYPE = "CONTEXT_METER_FORCE_REFRESH";
const CHAT_CHANGED_MESSAGE_TYPE = "CONTEXT_METER_CHAT_CHANGED";
const PATCH_FLAG = "__contextMeterGeminiFetchPatched";
const BATCHEXECUTE_PATH = "/_/BardChatUi/data/batchexecute";
const STREAM_GENERATE_PATH =
  "/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate";
const AUTHORITATIVE_CONVERSATION_RPC = "hNvQHb";

declare global {
  interface Window {
    [PATCH_FLAG]?: boolean;
  }
}

interface CapturedBatchRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

interface XhrInfo {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

// Captured at module load before any patching — always the real fetch.
let originalFetch: typeof window.fetch = window.fetch;

let lastHnvQhbRequest: CapturedBatchRequest | null = null;
let lastCapturedConversationId: string | null = null;
let maxBatchReqId = 0;
const xhrInfo = new WeakMap<XMLHttpRequest, XhrInfo>();

function isBatchExecuteUrl(url: string): boolean {
  return url.includes(BATCHEXECUTE_PATH);
}

function isStreamGenerateUrl(url: string): boolean {
  return url.includes(STREAM_GENERATE_PATH);
}

function headersToRecord(
  headers: HeadersInit | undefined | null,
): Record<string, string> {
  if (!headers) return {};
  if (headers instanceof Headers) {
    const out: Record<string, string> = {};
    headers.forEach((v, k) => { out[k] = v; });
    return out;
  }
  if (Array.isArray(headers)) {
    return Object.fromEntries(headers as [string, string][]);
  }
  return headers as Record<string, string>;
}

function stringifyBody(body: unknown): string {
  if (body == null) return "";
  if (typeof body === "string") return body;
  if (body instanceof URLSearchParams) return body.toString();
  return "";
}

function trackReqId(url: string): void {
  const match = url.match(/[?&]_reqid=(\d+)/);
  if (match) {
    const id = parseInt(match[1], 10);
    if (!isNaN(id) && id > maxBatchReqId) maxBatchReqId = id;
  }
}

/** Replace _reqid in a URL with a fresh value above the last seen counter. */
function withFreshReqId(url: string): string {
  if (maxBatchReqId <= 0) return url;
  const fresh = maxBatchReqId + 100000;
  return url.replace(/([?&]_reqid=)\d+/, `$1${fresh}`);
}

function postStreamStart(): void {
  window.postMessage(
    { type: STREAM_START_MESSAGE_TYPE },
    window.location.origin,
  );
}

function postStreamEnd(): void {
  window.postMessage(
    { type: STREAM_END_MESSAGE_TYPE },
    window.location.origin,
  );
}

async function refreshLastHnvQhbSnapshot(): Promise<void> {
  console.log("[ACM GEMINI REFRESH]", {
    hasRequest: lastHnvQhbRequest !== null,
    url: lastHnvQhbRequest?.url.slice(0, 80) ?? null,
  });

  if (!lastHnvQhbRequest) {
    return;
  }

  const { url, method, body } = lastHnvQhbRequest;
  const replayUrl = withFreshReqId(url);
  geminiDebug("replaying captured hNvQHb request", { url: replayUrl.slice(0, 120) });
  console.log("[ACM GEMINI REPLAY URL]", replayUrl.slice(0, 120));

  try {
    const response = await originalFetch(replayUrl, {
      method,
      headers: lastHnvQhbRequest.headers,
      body: body || null,
      credentials: "include",
    });

    if (!response.ok) {
      geminiDebugWarn("hNvQHb replay response not ok", { status: response.status });
      return;
    }

    const text = await response.text();
    // Process without requestInfo so lastHnvQhbRequest is not overwritten by replay.
    tryProcessBatchExecuteBody(text, "replay");
  } catch (err) {
    geminiDebugWarn("hNvQHb replay failed", { error: String(err) });
  }
}

async function consumeGeminiStream(response: Response): Promise<void> {
  postStreamStart();

  try {
    if (response.body) {
      const reader = response.body.getReader();
      while (true) {
        const { done } = await reader.read();
        if (done) break;
      }
    }
  } catch {
    // Ignore stream read errors.
  } finally {
    postStreamEnd();
    void refreshLastHnvQhbSnapshot();
  }
}

function attachStreamGenerateXhrListeners(xhr: XMLHttpRequest): void {
  let streamStarted = false;
  let streamEnded = false;

  xhr.addEventListener("readystatechange", function (this: XMLHttpRequest) {
    if (!streamStarted && this.readyState >= XMLHttpRequest.LOADING) {
      streamStarted = true;
      postStreamStart();
    }

    if (!streamEnded && this.readyState === XMLHttpRequest.DONE) {
      streamEnded = true;
      postStreamEnd();
      void refreshLastHnvQhbSnapshot();
    }
  });
}

function tryProcessBatchExecuteBody(
  rawText: string,
  transport: "fetch" | "xhr" | "replay",
  requestInfo?: CapturedBatchRequest,
): void {
  console.log("[ACM GEMINI TRY PROCESS]", {
    transport,
    bytes: rawText.length,
  });

  if (!rawText.trim()) {
    console.log("[ACM GEMINI TRY PROCESS] skipped — empty body");
    return;
  }

  geminiDebug(`batchexecute body received via ${transport}`, {
    responseBytes: rawText.length,
  });
  processBatchExecuteResponse(rawText, requestInfo);
}

function notifyConversationPayload(
  payload: unknown,
  source: "full-snapshot" | "partial" | "unknown",
): void {
  window.postMessage(
    { type: CONVERSATION_PAYLOAD_MESSAGE_TYPE, payload, source },
    window.location.origin,
  );
}

function notifyModelChange(
  modelSlug: string,
  source: "model-selection" | "conversation" = "model-selection",
): void {
  geminiDebug("postMessage MODEL_CHANGED", { modelSlug, source });
  window.postMessage(
    { type: MODEL_MESSAGE_TYPE, modelSlug, source },
    window.location.origin,
  );
}

function notifyLimitsDiscovered(limits: Record<string, number>): void {
  geminiDebug("postMessage LIMITS_DISCOVERED", limits);
  window.postMessage(
    { type: LIMITS_MESSAGE_TYPE, liveLimits: limits },
    window.location.origin,
  );
}

function processBatchExecuteResponse(
  rawText: string,
  requestInfo?: CapturedBatchRequest,
): void {
  console.log("[ACM GEMINI PROCESS RESPONSE]", {
    bytes: rawText.length,
  });

  const { payloads, diagnostics } = parseBatchExecuteResponseWithDiagnostics(rawText);

  console.log("[ACM GEMINI PARSE RESULT]", {
    payloadCount: payloads.length,
    rpcIds: payloads.map((entry) => entry.rpcId),
    frameCount: diagnostics.frameCount,
    frameLengths: diagnostics.frameLengths,
    jsonParseFailures: diagnostics.jsonParseFailures,
    wrbFrRecords: diagnostics.wrbFrRecords,
    usedFallback: diagnostics.usedFallback,
  });

  if (payloads.length === 0) {
    console.log("[ACM GEMINI PARSE RESULT] no wrb.fr payloads — preview:", rawText.slice(0, 200));
    geminiDebugWarn("batchexecute: no wrb.fr payloads found", {
      preview: rawText.slice(0, 200),
    });
  }

  let foundHnvQhb = false;

  for (const { innerJson, rpcId } of payloads) {
    const logContext = rpcId ?? "unknown-rpc";
    const modelSlug = extractModelSlug(innerJson, { logContext });
    const hasConversation = isGeminiConversationPayload(innerJson);
    const liveLimits = extractGeminiModelLimits(innerJson);

    console.log("[ACM GEMINI PAYLOAD TYPE]", { rpcId, hasConversation, modelSlug });

    if (Object.keys(liveLimits).length > 0) {
      notifyLimitsDiscovered(liveLimits);
    }

    if (hasConversation) {
      const parsed = parseGeminiConversationPayload(innerJson);
      console.log("[ACM GEMINI CONVERSATION SIZE]", {
        rpcId,
        messageCount: parsed?.messages.length ?? 0,
        imageCount: parsed?.images.length ?? 0,
        fileCount: parsed?.files.length ?? 0,
      });
    }

    if (rpcId !== AUTHORITATIVE_CONVERSATION_RPC && modelSlug) {
      notifyModelChange(modelSlug, "model-selection");
    }

    if (rpcId !== AUTHORITATIVE_CONVERSATION_RPC) {
      continue;
    }

    geminiDebug(`payload ${logContext}`, {
      hasConversation,
      hasModel: Boolean(modelSlug),
      innerTopLevelLength: Array.isArray(innerJson) ? innerJson.length : null,
    });

    if (!hasConversation) continue;

    foundHnvQhb = true;

    const source = isFullGeminiConversationSnapshot(innerJson)
      ? "full-snapshot"
      : "partial";

    geminiDebug("postMessage authoritative hNvQHb CONVERSATION_PAYLOAD", {
      source,
      rpcId,
      messageCount: parseGeminiConversationPayload(innerJson)?.messages.length ?? 0,
    });
    notifyConversationPayload(innerJson, source);
  }

  // Store the request that produced this hNvQHb payload so we can replay it later.
  // Only update from real browser requests, not from replayed requests (which pass no requestInfo).
  if (foundHnvQhb && requestInfo) {
    lastHnvQhbRequest = requestInfo;
    const captured = payloads.find((entry) => entry.rpcId === AUTHORITATIVE_CONVERSATION_RPC);
    const capturedParsed = captured
      ? parseGeminiConversationPayload(captured.innerJson)
      : null;
    lastCapturedConversationId = capturedParsed?.conversationId ?? null;
    console.log("[ACM GEMINI STORED REQUEST]", {
      url: requestInfo.url.slice(0, 80),
      bodyLength: requestInfo.body.length,
      conversationId: lastCapturedConversationId,
    });
  }
}

if (!window[PATCH_FLAG]) {
  window[PATCH_FLAG] = true;
  // Rebind here so any pre-patch wrapping that happened before module load is bypassed.
  originalFetch = window.fetch.bind(window);
  geminiDebug("network interceptors installed (MAIN world)");

  window.fetch = function (
    ...args: Parameters<typeof fetch>
  ): ReturnType<typeof fetch> {
    const input = args[0];
    const url =
      typeof input === "string"
        ? input
        : input instanceof Request
          ? input.url
          : input && typeof input === "object" && "url" in input
            ? String(input.url)
            : "";

    console.log("[ACM GEMINI] fetch", url);

    const batchRequestInfo: CapturedBatchRequest | undefined = isBatchExecuteUrl(url)
      ? {
          url,
          method: String(args[1]?.method ?? "POST"),
          headers: headersToRecord(args[1]?.headers),
          body: stringifyBody(args[1]?.body),
        }
      : undefined;

    return originalFetch(...args).then((response) => {
      if (!response.ok) return response;

      if (batchRequestInfo) {
        geminiDebug("batchexecute fetch intercepted", {
          url: url.slice(0, 120),
          status: response.status,
        });
        response
          .clone()
          .text()
          .then((text) => {
            tryProcessBatchExecuteBody(text, "fetch", batchRequestInfo);
          })
          .catch(() => {});
      }

      if (isStreamGenerateUrl(url)) {
        void consumeGeminiStream(response.clone());
      }

      return response;
    });
  };

  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  const originalSetRequestHeader = XMLHttpRequest.prototype.setRequestHeader;

  (XMLHttpRequest.prototype as any).open = function (
    this: XMLHttpRequest,
    ...args: any[]
  ) {
    const method = String(args[0] ?? "POST").toUpperCase();
    const url = String(args[1] ?? "");
    xhrInfo.set(this, { url, method, headers: {}, body: "" });
    if (isBatchExecuteUrl(url)) trackReqId(url);
    console.log("[ACM GEMINI XHR]", url);
    return (originalOpen as (...args: any[]) => void).apply(this, args);
  };

  (XMLHttpRequest.prototype as any).setRequestHeader = function (
    this: XMLHttpRequest,
    name: string,
    value: string,
  ) {
    const info = xhrInfo.get(this);
    if (info && isBatchExecuteUrl(info.url)) {
      info.headers[name] = value;
    }
    return (originalSetRequestHeader as (name: string, value: string) => void).call(this, name, value);
  };

  (XMLHttpRequest.prototype as any).send = function (
    this: XMLHttpRequest,
    ...args: any[]
  ) {
    const info = xhrInfo.get(this);
    const url = info?.url ?? "";

    if (info && isBatchExecuteUrl(url)) {
      info.body = stringifyBody(args[0]);
    }

    if (isStreamGenerateUrl(url)) {
      console.log("[ACM GEMINI XHR STREAM]", url.slice(0, 120));
      attachStreamGenerateXhrListeners(this);
    }

    if (isBatchExecuteUrl(url)) {
      // Snapshot info now — it may be mutated by later XHR calls on the same object.
      const capturedInfo: CapturedBatchRequest | undefined = info
        ? { url: info.url, method: info.method, headers: { ...info.headers }, body: info.body }
        : undefined;

      this.addEventListener(
        "load",
        function (this: XMLHttpRequest) {
          if (this.status < 200 || this.status >= 300) return;

          const body =
            typeof this.responseText === "string" ? this.responseText : "";
          console.log("[ACM GEMINI XHR RESPONSE]", url.slice(0, 120), {
            status: this.status,
            bytes: body.length,
          });
          tryProcessBatchExecuteBody(body, "xhr", capturedInfo);
        },
        { once: true },
      );
    }

    return (originalSend as (...args: any[]) => void).apply(this, args);
  };

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    if (event.data?.type === CHAT_CHANGED_MESSAGE_TYPE) {
      const nextConversationId =
        typeof event.data.conversationId === "string"
          ? event.data.conversationId
          : null;
      if (lastCapturedConversationId !== nextConversationId) {
        lastHnvQhbRequest = null;
      }
      geminiDebug("chat changed — reconciled hNvQHb capture", {
        conversationId: nextConversationId,
        keptCapture: lastCapturedConversationId === nextConversationId,
      });
      return;
    }
    if (event.data?.type === FORCE_REFRESH_MESSAGE_TYPE) {
      geminiDebug("FORCE_REFRESH received — replaying hNvQHb");
      void refreshLastHnvQhbSnapshot();
    }
  });
}

export {};
