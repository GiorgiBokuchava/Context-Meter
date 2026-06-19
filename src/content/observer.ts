type ObserverCallback = () => void;

const DEBOUNCE_MS = 400;
const POLL_INTERVAL_MS = 3000;

export function createConversationObserver(onChange: ObserverCallback): () => void {
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let lastUrl = location.href;

  const scheduleUpdate = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      onChange();
    }, DEBOUNCE_MS);
  };

  const observer = new MutationObserver((mutations) => {
    const hasRelevantChange = mutations.some(
      (m) =>
        m.type === "childList" ||
        (m.type === "characterData" && m.target.textContent?.trim()),
    );

    if (hasRelevantChange) {
      scheduleUpdate();
    }
  });

  const startObserving = () => {
    observer.disconnect();

    const target =
      document.querySelector("main") ??
      document.querySelector('[role="main"]') ??
      document.body;

    observer.observe(target, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  };

  const checkUrlChange = () => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      onChange();
    }
  };

  startObserving();
  pollTimer = setInterval(() => {
    checkUrlChange();
    startObserving();
  }, POLL_INTERVAL_MS);

  const onHistoryNavigation = () => {
    checkUrlChange();
    scheduleUpdate();
  };

  window.addEventListener("popstate", onHistoryNavigation);

  const originalPushState = history.pushState.bind(history);
  const originalReplaceState = history.replaceState.bind(history);

  history.pushState = (...args) => {
    originalPushState(...args);
    onHistoryNavigation();
  };

  history.replaceState = (...args) => {
    originalReplaceState(...args);
    onHistoryNavigation();
  };

  return () => {
    observer.disconnect();
    if (debounceTimer) clearTimeout(debounceTimer);
    if (pollTimer) clearInterval(pollTimer);
    window.removeEventListener("popstate", onHistoryNavigation);
    history.pushState = originalPushState;
    history.replaceState = originalReplaceState;
  };
}
