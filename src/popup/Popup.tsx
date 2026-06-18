import { useCallback, useEffect, useState } from "react";
import {
  loadWidgetSettings,
  saveWidgetSettings,
  type WidgetTheme,
} from "../shared/settings";
import { SettingsPanel } from "../ui/SettingsPanel";
import "../ui/SettingsPanel.css";
import "./Popup.css";

function resolveTheme(pref: WidgetTheme): "dark" | "light" {
  if (pref === "system") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }
  return pref;
}

export function Popup() {
  const [disabledSites, setDisabledSites] = useState<string[]>([]);
  const [themePreference, setThemePreference] = useState<WidgetTheme>("system");
  const [resolvedTheme, setResolvedTheme] = useState<"dark" | "light">("dark");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    void loadWidgetSettings().then((settings) => {
      setDisabledSites(settings.disabledSites || []);
      setThemePreference(settings.theme);
      setResolvedTheme(resolveTheme(settings.theme));
      setReady(true);
    });
  }, []);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");

    const handleChange = (event: MediaQueryListEvent) => {
      if (themePreference === "system") {
        setResolvedTheme(event.matches ? "dark" : "light");
      }
    };

    mediaQuery.addEventListener("change", handleChange);
    return () => mediaQuery.removeEventListener("change", handleChange);
  }, [themePreference]);

  const handleToggleSite = useCallback(
    async (site: string, enabled: boolean) => {
      let nextDisabled: string[];
      if (enabled) {
        nextDisabled = disabledSites.filter((s) => s !== site);
      } else {
        if (disabledSites.includes(site)) return;
        nextDisabled = [...disabledSites, site];
      }
      setDisabledSites(nextDisabled);
      await saveWidgetSettings({ disabledSites: nextDisabled });
    },
    [disabledSites],
  );

  if (!ready) {
    return null;
  }

  return (
    <div className={`acm-popup acm-theme-${resolvedTheme}`}>
      <div className="acm-popup-header">
        <span className="acm-popup-title">Settings</span>
      </div>
      <SettingsPanel
        disabledSites={disabledSites}
        onToggleSite={handleToggleSite}
      />
    </div>
  );
}
