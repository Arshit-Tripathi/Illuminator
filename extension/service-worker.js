// JEE Test Analyzer — Service Worker
// Handles PW session detection and opens the analyzer in its own window

const PW_API_HOST = 'https://api.penpencil.co';

// Open or focus one standalone analyzer window from the toolbar context menu.
async function openAnalyzerWindow() {
  const { analyzerWindowId } = await chrome.storage.local.get(['analyzerWindowId']);
  if (Number.isInteger(analyzerWindowId)) {
    try {
      await chrome.windows.update(analyzerWindowId, { focused: true });
      return;
    } catch {
      await chrome.storage.local.remove(['analyzerWindowId']);
    }
  }

  const analyzerWindow = await chrome.windows.create({
    url: chrome.runtime.getURL('sidepanel/index.html'),
    type: 'normal',
    width: 1180,
    height: 820,
    focused: true,
  });
  if (Number.isInteger(analyzerWindow.id)) {
    await chrome.storage.local.set({ analyzerWindowId: analyzerWindow.id });
  }
}

chrome.action.onClicked.addListener(tab => {
  if (!Number.isInteger(tab.windowId)) return;
  chrome.sidePanel.open({ windowId: tab.windowId })
    .catch(error => console.error('Could not open analyzer side panel:', error));
});

// Keep a separate-window option in the toolbar icon's right-click menu.
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'open-analyzer-new-window',
      title: 'Open JEE Test Analyzer in New Window',
      contexts: ['action'],
    });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== 'open-analyzer-new-window') return;
  openAnalyzerWindow().catch(error => console.error('Could not open analyzer window:', error));
});

chrome.windows.onRemoved.addListener(windowId => {
  chrome.storage.local.get(['analyzerWindowId']).then(({ analyzerWindowId }) => {
    if (analyzerWindowId === windowId) {
      return chrome.storage.local.remove(['analyzerWindowId']);
    }
  }).catch(error => console.error('Could not clear analyzer window state:', error));
});

// Listen for messages from content script
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'PW_BATCH_DETECTED' && message.batch?.batchId) {
    chrome.storage.local.set({ pwDetectedBatch: message.batch });
    sendResponse({ success: true });
    return;
  }
  if (message.type === 'PW_TOKEN_EXTRACTED') {
    // Store token transiently in extension storage — only used for sync, never exposed in UI
    chrome.storage.local.set({ pwAuthToken: message.token, pwSessionActive: true });
    sendResponse({ success: true });
  }

  if (message.type === 'CHECK_PW_LOGIN') {
    chrome.storage.local.get(['pwAuthToken'], (result) => {
      if (result.pwAuthToken) {
        checkPwLogin(result.pwAuthToken)
          .then((loggedIn) => sendResponse({ loggedIn }))
          .catch(() => sendResponse({ loggedIn: false }));
      } else {
        sendResponse({ loggedIn: false });
      }
    });
    return true;
  }
});

// Check if PW session is valid
async function checkPwLogin(token) {
  try {
    const response = await fetch(
      `${PW_API_HOST}/v3/test-service/tests?testType=All&testStatus=All&attemptStatus=All&page=1`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          'Client-id': 'WEB',
        },
      }
    );
    return response.ok;
  } catch {
    return false;
  }
}

// Try to extract PW auth token from cookies on install
chrome.runtime.onInstalled.addListener(async () => {
  try {
    const cookies = await chrome.cookies.getAll({ domain: '.penpencil.co' });
    const authCookie = cookies.find((c) => c.name === 'token' || c.name === 'auth_token');
    if (authCookie) {
      chrome.storage.local.set({ pwAuthToken: authCookie.value, pwSessionActive: true });
    }
  } catch (error) {
    console.error('Failed to extract PW cookie:', error);
  }
});
