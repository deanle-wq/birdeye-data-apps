/* Sends the access key of a private deploy (APP_ACCESS_KEY, see api/_lib/guard.mjs) with every API call of this page.
   Without that setting it changes nothing: the API never answers 401 `app_key_required`, so nothing is asked.
   With it, the page asks for the key once and keeps it in this browser. Copied to every app by scripts/fix_kit.py. */
(() => {
  const STORE = "birdeye-app-library:access-key";
  const send = window.fetch.bind(window);
  let key = "";
  let asking = null;
  let declined = false; // the dialog was closed without a key: a page that polls must not open it again
  // a header takes plain ASCII only: an accented letter would make every call on the page fail
  const PLAIN = /^[\x20-\x7e]*$/;
  const NOT_PLAIN = /[^\x20-\x7e]/g;
  try { key = localStorage.getItem(STORE) || ""; } catch { /* storage blocked: the key lasts until the page closes */ }

  const isApi = (input) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    return url.origin === location.origin && /\/api\//.test(url.pathname);
  };
  const withKey = (input, init) => {
    const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
    if (key) headers.set("x-app-key", key);
    return send(input, { ...init, headers });
  };
  async function refused(response) {
    if (response.status !== 401) return false;
    try { return (await response.clone().json()).code === "app_key_required"; } catch { return false; }
  }
  function remember(value) {
    key = value;
    try { if (value) localStorage.setItem(STORE, value); else localStorage.removeItem(STORE); } catch { /* as above */ }
  }
  if (!PLAIN.test(key)) remember(""); // saved before accented letters were refused
  // one dialog for every call that was refused at the same time; resolves to false when it is closed without a key
  function ask(wrong) {
    if (declined) return Promise.resolve(false);
    asking ??= new Promise((resolve) => {
      const dialog = document.createElement("dialog");
      dialog.setAttribute("aria-labelledby", "accessTitle");
      dialog.style.cssText = "margin:auto;max-width:min(360px,calc(100vw - 32px));padding:20px;border:1px solid #2a2e2c;border-radius:14px;background:#121413;color:#f2f5f3;font-size:14px;line-height:1.5;font-family:inherit";
      dialog.innerHTML = `<form method="dialog" style="display:grid;gap:12px">
        <strong id="accessTitle" style="font-size:16px">This app is private</strong>
        <label style="display:grid;gap:6px">Access key
          <input type="password" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" lang="en" required style="min-height:40px;padding:8px 10px;border:1px solid #3a403d;border-radius:8px;background:#0b0d0c;color:inherit;font:inherit"></label>
        <span role="alert" style="color:#ff9b8a"></span>
        <button value="ok" style="min-height:40px;border:0;border-radius:8px;background:#6ff5a2;color:#08120c;font:inherit;font-weight:600;cursor:pointer">Open the app</button>
      </form>`;
      const input = dialog.querySelector("input");
      const note = dialog.querySelector("[role=alert]");
      note.textContent = wrong ? "That key was not accepted. Try again." : "";
      // accented typing is taken out of the field as it arrives (after the keyboard has finished composing)
      const clean = () => {
        if (PLAIN.test(input.value)) return true;
        input.value = input.value.replace(NOT_PLAIN, "");
        note.textContent = "Accented letters are not accepted. Turn off Vietnamese (accented) typing and enter the key again.";
        return false;
      };
      input.addEventListener("input", (event) => { if (!event.isComposing) clean(); });
      input.addEventListener("compositionend", clean);
      dialog.addEventListener("submit", (event) => { if (!clean()) event.preventDefault(); });
      dialog.addEventListener("close", () => {
        const value = dialog.returnValue === "ok" ? input.value.replace(NOT_PLAIN, "").trim() : "";
        dialog.remove();
        remember(value);
        declined = !value;
        asking = null;
        resolve(Boolean(value));
      });
      document.body.append(dialog);
      dialog.showModal();
    });
    return asking;
  }

  window.fetch = async (input, init) => {
    if (!isApi(input)) return send(input, init);
    let used = key;
    let response = await withKey(input, init);
    while (await refused(response)) {
      // another call may have been given a new key while this one was on its way
      if (key === used && !(await ask(Boolean(used)))) return response;
      if (!key) return response;
      used = key;
      response = await withKey(input, init);
    }
    return response;
  };
})();
