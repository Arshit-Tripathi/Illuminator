// JEE Test Analyzer — Side Panel Bridge
// The side panel loads the built web app directly.
// Auth token is injected via a pre-script before the app loads.

(async function () {
  const { pwAuthToken } = await chrome.storage.local.get(['pwAuthToken']);
  const { skipPwLogin } = await chrome.storage.local.get(['skipPwLogin']);

  // If no token and no skip, show the connect screen
  if (!pwAuthToken && !skipPwLogin) {
    document.getElementById('root').innerHTML = `
      <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;background:#0f172a;color:#e2e8f0;font-family:system-ui,sans-serif;padding:2rem;text-align:center;">
        <div style="width:64px;height:64px;border-radius:16px;background:rgba(59,130,246,0.15);border:1px solid rgba(59,130,246,0.3);display:flex;align-items:center;justify-content:center;margin-bottom:1.5rem;">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#60a5fa" stroke-width="2">
            <path d="M9 12l2 2 4-4M21 12c0 4.97-4.03 9-9 9s-9-4.03-9-9 4.03-9 9-9 9 4.03 9 9z"/>
          </svg>
        </div>
        <h2 style="font-size:1.25rem;font-weight:700;margin-bottom:0.75rem;">JEE Test Analyzer</h2>
        <p style="font-size:0.875rem;color:#94a3b8;margin-bottom:1.5rem;max-width:280px;">
          Log into <a href="https://www.pw.live" target="_blank" style="color:#60a5fa;text-decoration:none;">pw.live</a> in your browser, then click the button below to connect.
        </p>
        <button id="connectBtn" style="background:#2563eb;color:white;border:none;padding:0.625rem 1.5rem;border-radius:0.5rem;font-size:0.875rem;font-weight:600;cursor:pointer;">
          Connect to PW
        </button>
        <button id="storedBtn" style="background:transparent;color:#94a3b8;border:1px solid #334155;padding:0.625rem 1.5rem;border-radius:0.5rem;font-size:0.875rem;font-weight:500;cursor:pointer;margin-top:0.75rem;">
          Continue with Stored Data
        </button>
      </div>
    `;

    const connectBtn = document.getElementById('connectBtn');
    const hint = document.createElement('p');
    hint.style.cssText = 'font-size:0.8rem;color:#fbbf24;margin-top:1rem;max-width:280px;min-height:1rem;';
    connectBtn.parentElement.appendChild(hint);

    const PW_TABS = ['https://www.pw.live/*', 'https://pw.live/*'];

    // Runs inside the pw.live page (executeScript). Returns a token-like string or null.
    function readTokenFromPage() {
      try {
        for (const key of Object.keys(localStorage)) {
          const k = key.toLowerCase();
          if (!k.includes('token') && !k.includes('auth')) continue;
          const v = localStorage.getItem(key);
          if (!v || v.length < 20) continue;
          try {
            const o = JSON.parse(v);
            const t = o && (o.token || o.accessToken || o.access_token);
            if (typeof t === 'string' && t.length > 20) return t;
          } catch (_) {
            if (v.length > 50 && !v.includes(' ')) return v;
          }
        }
      } catch (_) {}
      return null;
    }

    async function findToken() {
      // 1. Already captured (content script / earlier connect)
      const stored = (await chrome.storage.local.get(['pwAuthToken'])).pwAuthToken;
      if (stored) return stored;

      // 2. Cookies on PW domains
      for (const domain of ['.penpencil.co', '.pw.live']) {
        try {
          const cookies = await chrome.cookies.getAll({ domain });
          const c = cookies.find((x) => /^(token|auth_token|access_token)$/i.test(x.name) && x.value.length > 20);
          if (c) return c.value;
        } catch (_) {}
      }

      // 3. localStorage of an already-open pw.live tab (content scripts are not injected into tabs opened before the extension loaded)
      const tabs = await chrome.tabs.query({ url: PW_TABS });
      for (const tab of tabs) {
        try {
          const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readTokenFromPage });
          if (res && res.result) return res.result;
        } catch (_) {}
      }
      return null;
    }

    connectBtn.addEventListener('click', async () => {
      connectBtn.disabled = true;
      hint.textContent = 'Looking for your PW session…';
      try {
        const token = await findToken();
        if (token) {
          await chrome.storage.local.set({ pwAuthToken: token, pwSessionActive: true });
          chrome.runtime.sendMessage({ type: 'PW_TOKEN_EXTRACTED', token });
          location.reload();
          return;
        }
        // No session found: reuse an existing pw.live tab instead of opening a new one each click
        const tabs = await chrome.tabs.query({ url: PW_TABS });
        if (tabs.length) {
          await chrome.tabs.update(tabs[0].id, { active: true });
          hint.textContent = 'No login found in your pw.live tab. Log in there, then click Connect again.';
        } else {
          await chrome.tabs.create({ url: 'https://www.pw.live' });
          hint.textContent = 'Log into pw.live in the tab that just opened, then click Connect again.';
        }
      } catch (e) {
        hint.textContent = 'Could not read PW session: ' + (e && e.message ? e.message : e);
      } finally {
        connectBtn.disabled = false;
      }
    });

    document.getElementById('storedBtn').addEventListener('click', () => {
      chrome.storage.local.set({ skipPwLogin: true });
      location.reload();
    });
    return;
  }

  // We have a token or skip — redirect to the built app page
  // The app page will check for the token in chrome.storage
  window.location.href = chrome.runtime.getURL('app/index.html');
})();
