interface SettingsPanelProps {
  disabledSites: string[];
  onToggleSite: (site: string, enabled: boolean) => void;
  showCurrentSiteWarning?: boolean;
}

export function SettingsPanel({
  disabledSites,
  onToggleSite,
  showCurrentSiteWarning = false,
}: SettingsPanelProps) {
  return (
    <div className="acm-settings-view">
      <div className="acm-settings-title-row">Supported Websites</div>
      <div className="acm-settings-toggle-row">
        <span className="acm-settings-label">ChatGPT (chatgpt.com)</span>
        <label className="acm-switch">
          <input
            type="checkbox"
            checked={!disabledSites.includes("chatgpt")}
            onChange={(e) => onToggleSite("chatgpt", e.target.checked)}
          />
          <span className="acm-slider" />
        </label>
      </div>
      <div className="acm-settings-toggle-row">
        <span className="acm-settings-label">Claude (claude.ai)</span>
        <label className="acm-switch">
          <input
            type="checkbox"
            checked={!disabledSites.includes("claude")}
            onChange={(e) => onToggleSite("claude", e.target.checked)}
          />
          <span className="acm-slider" />
        </label>
      </div>
      <div className="acm-settings-toggle-row">
        <span className="acm-settings-label">Gemini (gemini.google.com)</span>
        <label className="acm-switch">
          <input
            type="checkbox"
            checked={!disabledSites.includes("gemini")}
            onChange={(e) => onToggleSite("gemini", e.target.checked)}
          />
          <span className="acm-slider" />
        </label>
      </div>

      {showCurrentSiteWarning && (
        <div className="acm-settings-warning-box">
          Disabling this site will hide the widget immediately. You can re-enable
          it from another supported site.
        </div>
      )}
    </div>
  );
}
