const DEBUG_STORAGE_KEY = "acm-debug";

export function isAcmDebugEnabled(): boolean {
  try {
    const value = localStorage.getItem(DEBUG_STORAGE_KEY);
    return value === "1" || value === "true";
  } catch {
    return false;
  }
}

export function setAcmDebugEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(DEBUG_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // Ignore storage errors.
  }
}

export function acmDebug(label: string, data?: unknown): void {
  if (!isAcmDebugEnabled()) return;

  if (data === undefined) {
    console.debug(`[ACM] ${label}`);
    return;
  }

  console.debug(`[ACM] ${label}`, data);
}

export function acmDebugWarn(label: string, data?: unknown): void {
  if (!isAcmDebugEnabled()) return;

  if (data === undefined) {
    console.warn(`[ACM] ${label}`);
    return;
  }

  console.warn(`[ACM] ${label}`, data);
}

declare global {
  interface Window {
    __acmDebug?: {
      enable: () => void;
      disable: () => void;
      enabled: () => boolean;
    };
  }
}

if (typeof window !== "undefined") {
  window.__acmDebug = {
    enable: () => setAcmDebugEnabled(true),
    disable: () => setAcmDebugEnabled(false),
    enabled: isAcmDebugEnabled,
  };
}
