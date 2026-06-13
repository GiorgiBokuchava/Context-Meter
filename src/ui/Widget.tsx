import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { UsageStatus, WidgetState } from "../shared/types";
import {
  loadWidgetSettings,
  saveWidgetSettings,
  type CollapsedDisplayMode,
  type WidgetTheme,
} from "../shared/settings";

interface WidgetProps {
  state: WidgetState;
}

const TOOLTIPS = {
  contextWindow: "How much this model can remember in one chat.",
  tokensUsed: "Estimated tokens used so far.",
  remaining: "Estimated space left in this chat's context.",
  usage: "How full the context window is.",
  statusHealthy: "Plenty of room left.",
  statusWarning: "Getting full. Older details may become less reliable.",
  statusCritical:
    "Context is full. Earlier details may be forgotten. Consider starting a new chat.",
  messages: "Messages in this conversation.",
  text: "Tokens from message text.",
  images: "Tokens from attached images.",
  files: "Tokens from uploaded files.",
} as const;

const TOOLTIP_MARGIN = 8;
const TOOLTIP_DELAY_MS = 200;

const TOOLTIP_STYLE: CSSProperties = {
  position: "fixed",
  maxWidth: "min(220px, calc(100vw - 16px))",
  padding: "8px 10px",
  borderRadius: "8px",
  background: "rgba(9, 9, 11, 0.96)",
  border: "1px solid rgba(63, 63, 70, 0.9)",
  boxShadow: "0 8px 24px rgba(0, 0, 0, 0.45)",
  fontSize: "11px",
  fontWeight: 400,
  lineHeight: 1.45,
  color: "#d4d4d8",
  zIndex: 2147483647,
  fontFamily:
    '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  pointerEvents: "none",
  whiteSpace: "normal",
  textAlign: "left",
};

function statusTooltip(status: UsageStatus): string {
  switch (status) {
    case "healthy":
      return TOOLTIPS.statusHealthy;
    case "warning":
      return TOOLTIPS.statusWarning;
    case "critical":
      return TOOLTIPS.statusCritical;
  }
}

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return n.toLocaleString();
}

function formatFull(n: number): string {
  return n.toLocaleString();
}

function statusLabel(status: WidgetState["status"]): string {
  switch (status) {
    case "healthy":
      return "Healthy";
    case "warning":
      return "Warning";
    case "critical":
      return "Critical";
  }
}

function getTooltipStyle(theme: "dark" | "light"): CSSProperties {
  const isLight = theme === "light";
  return {
    ...TOOLTIP_STYLE,
    background: isLight ? "rgba(255, 255, 255, 0.98)" : "rgba(9, 9, 11, 0.96)",
    border: isLight ? "1px solid rgba(228, 228, 231, 0.9)" : "1px solid rgba(63, 63, 70, 0.9)",
    color: isLight ? "#27272a" : "#d4d4d8",
    boxShadow: isLight ? "0 8px 24px rgba(0, 0, 0, 0.08)" : "0 8px 24px rgba(0, 0, 0, 0.45)",
  };
}

function Tooltip({
  content,
  children,
  theme = "dark",
}: {
  content: ReactNode;
  children: ReactNode;
  theme?: "dark" | "light";
}) {
  const [open, setOpen] = useState(false);
  const [positioned, setPositioned] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0 });
  const anchorRef = useRef<HTMLSpanElement>(null);
  const popupRef = useRef<HTMLSpanElement>(null);
  const showTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearShowTimer = useCallback(() => {
    if (showTimerRef.current) {
      clearTimeout(showTimerRef.current);
      showTimerRef.current = null;
    }
  }, []);

  const scheduleShow = useCallback(() => {
    clearShowTimer();
    showTimerRef.current = setTimeout(() => {
      showTimerRef.current = null;
      setOpen(true);
    }, TOOLTIP_DELAY_MS);
  }, [clearShowTimer]);

  const hide = useCallback(() => {
    clearShowTimer();
    setOpen(false);
  }, [clearShowTimer]);

  useEffect(() => () => clearShowTimer(), [clearShowTimer]);

  useLayoutEffect(() => {
    if (!open) {
      setPositioned(false);
      return;
    }

    const anchor = anchorRef.current;
    const popup = popupRef.current;
    if (!anchor || !popup) return;

    const anchorRect = anchor.getBoundingClientRect();
    const popupRect = popup.getBoundingClientRect();

    let left =
      anchorRect.left + anchorRect.width / 2 - popupRect.width / 2;
    let top = anchorRect.top - popupRect.height - TOOLTIP_MARGIN;

    const maxLeft = window.innerWidth - popupRect.width - TOOLTIP_MARGIN;
    left = Math.max(TOOLTIP_MARGIN, Math.min(left, maxLeft));

    if (top < TOOLTIP_MARGIN) {
      top = anchorRect.bottom + TOOLTIP_MARGIN;
    }

    const maxTop = window.innerHeight - popupRect.height - TOOLTIP_MARGIN;
    top = Math.max(TOOLTIP_MARGIN, Math.min(top, maxTop));

    setCoords({ top, left });
    setPositioned(true);
  }, [open, content]);

  return (
    <>
      <span
        ref={anchorRef}
        className="acm-tooltip-anchor"
        onMouseEnter={scheduleShow}
        onMouseLeave={hide}
        onFocus={scheduleShow}
        onBlur={hide}
      >
        {children}
      </span>
      {open &&
        createPortal(
          <span
            ref={popupRef}
            role="tooltip"
            style={{
              ...getTooltipStyle(theme),
              top: coords.top,
              left: coords.left,
              opacity: positioned ? 1 : 0,
            }}
          >
            {content}
          </span>,
          document.body,
        )}
    </>
  );
}

function LabelWithTooltip({
  label,
  tip,
  theme = "dark",
}: {
  label: string;
  tip: string;
  theme?: "dark" | "light";
}) {
  return (
    <Tooltip content={tip} theme={theme}>
      <span className="acm-label acm-label-tip">{label}</span>
    </Tooltip>
  );
}

function CircleIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="8" />
    </svg>
  );
}

function SettingsIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

function BackIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="19" y1="12" x2="5" y2="12" />
      <polyline points="12 19 5 12 12 5" />
    </svg>
  );
}

function SunIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="M4.93 4.93l1.41 1.41" />
      <path d="M17.66 17.66l1.41 1.41" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
      <path d="M6.34 17.66l-1.41 1.41" />
      <path d="M19.07 4.93l-1.41 1.41" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
    </svg>
  );
}

function CompactIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <rect x="4" y="7" width="16" height="10" rx="3" />
    </svg>
  );
}

function CircleIndicator({
  usagePercent,
  status,
}: {
  usagePercent: number;
  status: WidgetState["status"];
}) {
  const radius = 9;
  const strokeWidth = 3;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.min(100, Math.max(0, usagePercent));
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <svg className="acm-circle-svg" viewBox="0 0 24 24" aria-hidden="true">
      <circle
        className="acm-circle-track"
        cx="12"
        cy="12"
        r={radius}
        fill="none"
        strokeWidth={strokeWidth}
      />
      <circle
        className={`acm-circle-progress acm-status-${status}`}
        cx="12"
        cy="12"
        r={radius}
        fill="none"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        transform="rotate(-90 12 12)"
      />
    </svg>
  );
}

function getCurrentProvider(): string | null {
  if (
    typeof window !== "undefined" &&
    (window.location.hostname.includes("chatgpt.com") ||
      window.location.hostname.includes("chat.openai.com"))
  ) {
    return "chatgpt";
  }

  if (typeof window !== "undefined" && window.location.hostname.includes("claude.ai")) {
    return "claude";
  }

  return null;
}

export function Widget({ state }: WidgetProps) {
  const [expanded, setExpanded] = useState(false);
  const [collapsedMode, setCollapsedMode] =
    useState<CollapsedDisplayMode>("circle");
  const [themePreference, setThemePreference] = useState<WidgetTheme>("system");
  const [resolvedTheme, setResolvedTheme] = useState<"dark" | "light">("dark");
  const [showSettings, setShowSettings] = useState(false);
  const [disabledSites, setDisabledSites] = useState<string[]>([]);
  const widgetRef = useRef<HTMLDivElement>(null);

  const {
    model,
    tokensUsed,
    contextWindow,
    tokensRemaining,
    usagePercent,
    status,
    messageCount,
    imageCount,
    fileCount,
    tokenBreakdown,
  } = state;

  const barWidth = Math.min(100, Math.max(0, usagePercent));

  useEffect(() => {
    loadWidgetSettings().then((settings) => {
      setCollapsedMode(settings.collapsedDisplayMode);
      setThemePreference(settings.theme);
      setDisabledSites(settings.disabledSites || []);
    });
  }, []);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");

    const resolveAndSetTheme = (pref: WidgetTheme) => {
      if (pref === "system") {
        setResolvedTheme(mediaQuery.matches ? "dark" : "light");
      } else {
        setResolvedTheme(pref);
      }
    };

    resolveAndSetTheme(themePreference);

    const handleSystemThemeChange = (e: MediaQueryListEvent) => {
      const nextTheme = e.matches ? "dark" : "light";
      setResolvedTheme(nextTheme);
      setThemePreference("system");
      void saveWidgetSettings({ theme: "system" });
    };

    mediaQuery.addEventListener("change", handleSystemThemeChange);
    return () => {
      mediaQuery.removeEventListener("change", handleSystemThemeChange);
    };
  }, [themePreference]);

  useEffect(() => {
    if (!expanded) return;

    const close = () => {
      setExpanded(false);
      setShowSettings(false);
    };

    const handleClickOutside = (event: MouseEvent) => {
      const path = event.composedPath();
      if (widgetRef.current && path.includes(widgetRef.current)) return;
      close();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [expanded]);

  const handleCollapsedClick = useCallback(() => {
    setExpanded(true);
  }, []);

  const handleModeChange = useCallback(
    async (mode: CollapsedDisplayMode) => {
      setCollapsedMode(mode);
      await saveWidgetSettings({ collapsedDisplayMode: mode });
    },
    [],
  );

  const handleThemeToggle = useCallback(
    async (event: React.MouseEvent) => {
      event.stopPropagation();
      const nextTheme: "dark" | "light" = resolvedTheme === "dark" ? "light" : "dark";
      setResolvedTheme(nextTheme);
      setThemePreference(nextTheme);
      await saveWidgetSettings({ theme: nextTheme });
    },
    [resolvedTheme],
  );

  const handleViewToggle = useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation();
      const next: CollapsedDisplayMode =
        collapsedMode === "circle" ? "pill" : "circle";
      void handleModeChange(next);
      setExpanded(false);
    },
    [collapsedMode, handleModeChange],
  );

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

  const currentProvider = getCurrentProvider();
  if (currentProvider && disabledSites.includes(currentProvider)) {
    return null;
  }

  const collapsedClass =
    collapsedMode === "circle" ? "acm-mode-circle" : "acm-mode-pill";
  const themeClass = `acm-theme-${resolvedTheme}`;

  return (
    <div
      ref={widgetRef}
      className={`acm-widget ${themeClass} ${expanded ? "acm-expanded" : `acm-collapsed ${collapsedClass}`}`}
      onClick={!expanded ? handleCollapsedClick : undefined}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (!expanded && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          handleCollapsedClick();
        }
      }}
      aria-label="AI Context Meter"
      aria-expanded={expanded}
    >
      {!expanded ? (
        collapsedMode === "circle" ? (
          <div className="acm-circle-content">
            <CircleIndicator usagePercent={usagePercent} status={status} />
          </div>
        ) : (
          <div className="acm-collapsed-content">
            <span className="acm-model">{model}</span>
            <span className="acm-usage-line">
              {formatCompact(tokensUsed)} / {formatCompact(contextWindow)}
            </span>
            <span className={`acm-percent acm-status-${status}`}>
              {Math.round(usagePercent)}%
            </span>
          </div>
        )
      ) : (
        <div className="acm-expanded-content">
          <div className="acm-header">
            {showSettings ? (
              <div className="acm-header-title-container">
                <button
                  type="button"
                  className="acm-view-toggle-btn acm-back-btn"
                  onClick={() => setShowSettings(false)}
                  aria-label="Back to main view"
                  title="Back"
                >
                  <BackIcon />
                </button>
                <span className="acm-title">Settings</span>
              </div>
            ) : (
              <>
                <span className="acm-title">Context Meter</span>
                <div className="acm-header-actions">
                  <button
                    type="button"
                    className="acm-view-toggle-btn"
                    onClick={() => setShowSettings(true)}
                    aria-label="Open settings"
                    title="Settings"
                  >
                    <SettingsIcon />
                  </button>
                  <button
                    type="button"
                    className="acm-view-toggle-btn"
                    onClick={handleThemeToggle}
                    aria-label={
                      resolvedTheme === "dark"
                        ? "Switch to light mode"
                        : "Switch to dark mode"
                    }
                    title={
                      resolvedTheme === "dark"
                        ? "Light mode"
                        : "Dark mode"
                    }
                  >
                    {resolvedTheme === "dark" ? <SunIcon /> : <MoonIcon />}
                  </button>
                  <button
                    type="button"
                    className="acm-view-toggle-btn"
                    onClick={handleViewToggle}
                    aria-label={
                      collapsedMode === "circle"
                        ? "Switch to compact view"
                        : "Switch to circle view"
                    }
                    title={
                      collapsedMode === "circle" ? "Compact view" : "Circle view"
                    }
                  >
                    {collapsedMode === "circle" ? <CompactIcon /> : <CircleIcon />}
                  </button>
                  <Tooltip content={statusTooltip(status)} theme={resolvedTheme}>
                    <span className={`acm-badge acm-status-${status}`}>
                      {statusLabel(status)}
                    </span>
                  </Tooltip>
                </div>
              </>
            )}
          </div>

          {showSettings ? (
            <div className="acm-settings-view">
              <div className="acm-settings-title-row">Supported Websites</div>
              <div className="acm-settings-toggle-row">
                <span className="acm-settings-label">ChatGPT (chatgpt.com)</span>
                <label className="acm-switch">
                  <input
                    type="checkbox"
                    checked={!disabledSites.includes("chatgpt")}
                    onChange={(e) => handleToggleSite("chatgpt", e.target.checked)}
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
                    onChange={(e) => handleToggleSite("claude", e.target.checked)}
                  />
                  <span className="acm-slider" />
                </label>
              </div>

              {disabledSites.includes(currentProvider ?? "") && (
                <div className="acm-settings-warning-box">
                  Disabling this site will hide the widget immediately. You can re-enable it from another supported site.
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="acm-row">
                <span className="acm-label">Model</span>
                <span className="acm-value">{model}</span>
              </div>

              <div className="acm-row">
                <LabelWithTooltip label="Tokens Used" tip={TOOLTIPS.tokensUsed} theme={resolvedTheme} />
                <span className="acm-value">{formatFull(tokensUsed)}</span>
              </div>

              <div className="acm-row">
                <LabelWithTooltip label="Context Left" tip={TOOLTIPS.remaining} theme={resolvedTheme} />
                <span className="acm-value">{formatFull(tokensRemaining)}</span>
              </div>

              <div className="acm-row">
                <LabelWithTooltip label="Full Window" tip={TOOLTIPS.contextWindow} theme={resolvedTheme} />
                <span className="acm-value">{formatFull(contextWindow)}</span>
              </div>

              <div className="acm-row">
                <LabelWithTooltip label="Usage" tip={TOOLTIPS.usage} theme={resolvedTheme} />
                <span className="acm-value">{Math.round(usagePercent)}%</span>
              </div>

              <div className="acm-row">
                <LabelWithTooltip label="Messages" tip={TOOLTIPS.messages} theme={resolvedTheme} />
                <span className="acm-value">{messageCount}</span>
              </div>

              <div className="acm-row">
                <LabelWithTooltip label="Text" tip={TOOLTIPS.text} theme={resolvedTheme} />
                <span className="acm-value">{formatFull(tokenBreakdown.text)}</span>
              </div>

              {imageCount > 0 && (
                <div className="acm-row">
                  <LabelWithTooltip label="Images" tip={TOOLTIPS.images} theme={resolvedTheme} />
                  <span className="acm-value">
                    {imageCount} {imageCount === 1 ? "image" : "images"} /{" "}
                    {formatFull(tokenBreakdown.images)} est. tokens
                  </span>
                </div>
              )}

              {fileCount > 0 && (
                <div className="acm-row">
                  <LabelWithTooltip label="Files" tip={TOOLTIPS.files} theme={resolvedTheme} />
                  <span className="acm-value">
                    {fileCount} {fileCount === 1 ? "file" : "files"} /{" "}
                    {formatFull(tokenBreakdown.files)} est. tokens
                  </span>
                </div>
              )}

              <div className="acm-progress-track">
                <div
                  className={`acm-progress-fill acm-status-${status}`}
                  style={{ width: `${barWidth}%` }}
                />
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
