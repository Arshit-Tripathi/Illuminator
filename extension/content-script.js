// Content script — runs on pw.live pages
// Extracts the PW auth token from the page's localStorage or cookies

(function () {
  function detectSelectedBatch() {
    const found = new Map();
    try {
      for (const entry of performance.getEntriesByType('resource')) {
        if (!entry.name.includes('api.penpencil.co')) continue;
        try {
          const url = new URL(entry.name);
          const batchId = url.searchParams.get('batchId');
          if (!batchId) continue;
          const categoryId = url.searchParams.get('categoryId') || '';
          const categorySectionId = url.searchParams.get('categorySectionId') || '';
          found.set(batchId, { batchId, categoryId, categorySectionId });
        } catch { /* Ignore non-URL resource entries. */ }
      }
      const selected = [...found.values()].at(-1);
      if (selected) chrome.runtime.sendMessage({ type: 'PW_BATCH_DETECTED', batch: selected });
    } catch (error) {
      console.debug('Could not inspect PW batch requests:', error);
    }
  }

  function extractToken() {
    // Try localStorage first (PW stores auth token there)
    try {
      const keys = Object.keys(localStorage);
      for (const key of keys) {
        if (key.toLowerCase().includes('token') || key.toLowerCase().includes('auth')) {
          const value = localStorage.getItem(key);
          if (value && value.length > 20) {
            try {
              const parsed = JSON.parse(value);
              if (parsed.token || parsed.accessToken || parsed.access_token) {
                chrome.runtime.sendMessage({
                  type: 'PW_TOKEN_EXTRACTED',
                  token: parsed.token || parsed.accessToken || parsed.access_token,
                });
                return;
              }
            } catch {
              // Not JSON, use raw value
              if (value.length > 50 && !value.includes(' ')) {
                chrome.runtime.sendMessage({
                  type: 'PW_TOKEN_EXTRACTED',
                  token: value,
                });
                return;
              }
            }
          }
        }
      }
    } catch (e) {
      console.error('Token extraction error:', e);
    }
  }

  detectSelectedBatch();
  setTimeout(detectSelectedBatch, 1800);

  // Extract on page load
  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    setTimeout(extractToken, 1000);
  } else {
    window.addEventListener('load', () => setTimeout(extractToken, 1000));
  }

  // Re-extract on SPA navigation
  let lastUrl = location.href;
  new MutationObserver(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      setTimeout(extractToken, 2000);
      setTimeout(detectSelectedBatch, 2200);
    }
  }).observe(document.body, { childList: true, subtree: true });
})();
