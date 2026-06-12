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
} from "../shared/settings";

interface WidgetProps {
  state: WidgetState;
}

const TOOLTIPS = {
  contextWindow: "How much this model can remember in one chat.",
  tokensUsed: "Estimated tokens used so far.",
  remaining: "Tokens left before you hit the limit.",
  usage: "How full the context window is.",
  statusHealthy: "Plenty of room left.",
  statusWarning: "Getting full — earlier messages may drop soon.",
  statusCritical: "Nearly full — start a new chat or remove content.",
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

function Tooltip({
  content,
  children,
}: {
  content: ReactNode;
  children: ReactNode;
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
              ...TOOLTIP_STYLE,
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
}: {
  label: string;
  tip: string;
}) {
  return (
    <Tooltip content={tip}>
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

export function Widget({ state }: WidgetProps) {
  const [expanded, setExpanded] = useState(false);
  const [collapsedMode, setCollapsedMode] =
    useState<CollapsedDisplayMode>("circle");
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
    });
  }, []);

  useEffect(() => {
    if (!expanded) return;

    const close = () => setExpanded(false);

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

  const collapsedClass =
    collapsedMode === "circle" ? "acm-mode-circle" : "acm-mode-pill";

  return (
    <div
      ref={widgetRef}
      className={`acm-widget ${expanded ? "acm-expanded" : `acm-collapsed ${collapsedClass}`}`}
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
            <span className="acm-title">Context Meter</span>
            <div className="acm-header-actions">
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
              <Tooltip content={statusTooltip(status)}>
                <span className={`acm-badge acm-status-${status}`}>
                  {statusLabel(status)}
                </span>
              </Tooltip>
            </div>
          </div>

          <div className="acm-row">
            <span className="acm-label">Model</span>
            <span className="acm-value">{model}</span>
          </div>

          <div className="acm-row">
            <LabelWithTooltip label="Tokens Used" tip={TOOLTIPS.tokensUsed} />
            <span className="acm-value">{formatFull(tokensUsed)}</span>
          </div>

          <div className="acm-row">
            <LabelWithTooltip label="Remaining" tip={TOOLTIPS.remaining} />
            <span className="acm-value">{formatFull(tokensRemaining)}</span>
          </div>

          <div className="acm-row">
            <LabelWithTooltip label="Context" tip={TOOLTIPS.contextWindow} />
            <span className="acm-value">{formatFull(contextWindow)}</span>
          </div>

          <div className="acm-row">
            <LabelWithTooltip label="Usage" tip={TOOLTIPS.usage} />
            <span className="acm-value">{Math.round(usagePercent)}%</span>
          </div>

          <div className="acm-row">
            <LabelWithTooltip label="Messages" tip={TOOLTIPS.messages} />
            <span className="acm-value">{messageCount}</span>
          </div>

          <div className="acm-row">
            <LabelWithTooltip label="Text" tip={TOOLTIPS.text} />
            <span className="acm-value">{formatFull(tokenBreakdown.text)}</span>
          </div>

          {imageCount > 0 && (
            <div className="acm-row">
              <LabelWithTooltip label="Images" tip={TOOLTIPS.images} />
              <span className="acm-value">
                {imageCount} {imageCount === 1 ? "image" : "images"} /{" "}
                {formatFull(tokenBreakdown.images)} est. tokens
              </span>
            </div>
          )}

          {fileCount > 0 && (
            <div className="acm-row">
              <LabelWithTooltip label="Files" tip={TOOLTIPS.files} />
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
        </div>
      )}
    </div>
  );
}
