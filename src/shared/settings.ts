export type CollapsedDisplayMode = "circle" | "pill";
export type WidgetTheme = "dark" | "light" | "system";

export interface WidgetSettings {
  collapsedDisplayMode: CollapsedDisplayMode;
  theme: WidgetTheme;
  disabledSites: string[];
}

const STORAGE_KEY = "acm_widget_settings";

const DEFAULT_SETTINGS: WidgetSettings = {
  collapsedDisplayMode: "circle",
  theme: "system",
  disabledSites: [],
};

export async function loadWidgetSettings(): Promise<WidgetSettings> {
  try {
    const result = await chrome.storage.local.get(STORAGE_KEY);
    const stored = result[STORAGE_KEY];
    if (!stored || typeof stored !== "object") return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...stored };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function saveWidgetSettings(
  partial: Partial<WidgetSettings>,
): Promise<WidgetSettings> {
  const current = await loadWidgetSettings();
  const next = { ...current, ...partial };
  await chrome.storage.local.set({ [STORAGE_KEY]: next });
  return next;
}
