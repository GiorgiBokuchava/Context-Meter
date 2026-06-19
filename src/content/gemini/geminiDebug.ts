const DEBUG_STORAGE_KEY = "acm-gemini-debug";

export function isGeminiDebugEnabled(): boolean {
  try {
    const value = localStorage.getItem(DEBUG_STORAGE_KEY);
    return value === "1" || value === "true";
  } catch {
    return true;
  }
}

export function setGeminiDebugEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(DEBUG_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // Ignore storage errors.
  }
}

export function geminiDebug(label: string, data?: unknown): void {
  if (!isGeminiDebugEnabled()) return;

  if (data === undefined) {
    console.debug(`[ACM Gemini] ${label}`);
    return;
  }

  console.debug(`[ACM Gemini] ${label}`, data);
}

export function geminiDebugWarn(label: string, data?: unknown): void {
  if (!isGeminiDebugEnabled()) return;

  if (data === undefined) {
    console.warn(`[ACM Gemini] ${label}`);
    return;
  }

  console.warn(`[ACM Gemini] ${label}`, data);
}

declare global {
  interface Window {
    __acmGeminiDebug?: {
      enable: () => void;
      disable: () => void;
      enabled: () => boolean;
    };
  }
}

if (typeof window !== "undefined") {
  window.__acmGeminiDebug = {
    enable: () => setGeminiDebugEnabled(true),
    disable: () => setGeminiDebugEnabled(false),
    enabled: isGeminiDebugEnabled,
  };
}
