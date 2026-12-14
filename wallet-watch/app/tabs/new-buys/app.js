(() => {
  "use strict";

  const CONCURRENCY = 2; // wallets read at once (each is 1-5 trade pages + 2 market calls)

  const state = {
    config: null,
    presets: [],
    results: new Map(), // lower-cased address → { status, data, error, at }
    loadToken: 0,
    loading: false,
  };

  const $ = (selector) => document.querySelector(selector);
  const elements = {
    pageState: $("#pageState"),
    pageEyebrow: $("#pageEyebrow"),
    pageTitle: $("#pageTitle"),
    pageLede: $("#pageLede"),
    form: $("#walletForm"),
    presetSelect: $("#presetSelect"),
    walletInput: $("#walletInput"),
    titleInput: $("#titleInput"),
    hoursInput: $("#hoursInput"),
    minUsdInput: $("#minUsdInput"),
    perWalletInput: $("#perWalletInput"),
    evmChainSelect: $("#evmChainSelect"),
    loadButton: $("#loadButton"),
    refreshButton: $("#refreshButton"),
    formError: $("#formError"),
    metricGrid: $("#metricGrid"),
    summaryLine: $("#summaryLine"),
    feedLine: $("#feedLine"),
    feedBody: $("#feedTable tbody"),
    feedEmpty: $("#feedEmpty"),
    feedEmptyTitle: $("#feedEmptyTitle"),
    feedEmptyText: $("#feedEmptyText"),
    walletTable: $("#walletTable"),
    walletBody: $("#walletTable tbody"),
    walletsEmpty: $("#walletsEmpty"),
    toast: $("#toast"),
  };

  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const compactMoney = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
  const preciseMoney = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumSignificantDigits: 4 });
  const count = new Intl.NumberFormat("en-US");
  const CHAIN_NAMES = { solana: "Solana", bsc: "BNB Chain", base: "Base", ethereum: "Ethereum" };

  function escapeHtml(value) {
    return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
  }
  const hasNumber = (value) => typeof value === "number" && Number.isFinite(value);

  function formatMoney(value, compact = false) {
    if (!hasNumber(value)) return "N/A";
    if (value !== 0 && Math.abs(value) < 1) return preciseMoney.format(value);
    return (compact ? compactMoney : money).format(value);
  }

  function formatPct(value) {
    if (!hasNumber(value)) return "N/A";
    const sign = value > 0 ? "+" : "";
    return `${sign}${Math.abs(value) >= 1000 ? count.format(Math.round(value)) : value.toFixed(1)}%`;
  }

  function ago(ts) {
    const seconds = Math.max(0, Math.floor(Date.now() / 1000) - ts);
    if (seconds < 60) return `${seconds}s ago`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m ago`;
    return `${Math.floor(seconds / 86400)}d ${Math.floor((seconds % 86400) / 3600)}h ago`;
  }

  function clock(ts) {
    return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(ts * 1000));
  }

  function shortAddress(address) {
    const text = String(address || "");
    return text.length > 14 ? `${text.slice(0, 6)}…${text.slice(-4)}` : text;
  }

  function initials(text) {
    const words = String(text || "").replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).filter(Boolean);
    return (words.slice(0, 2).map((part) => part[0]).join("") || "W").toUpperCase();
  }

  const walletName = (wallet) => wallet.label || shortAddress(wallet.address);
  const tokenName = (row) => (row.symbol && row.symbol.toLowerCase() !== "unknown" ? row.symbol : row.name || shortAddress(row.address));

  // Token logos: IPFS links try three gateways, other hosts fall back to an image proxy, the letter mark stays underneath.
  function logoSources(url) {
    const text = String(url || "").trim();
    if (!/^(https?|ipfs):\/\//i.test(text)) return [];
    const cid = (text.match(/^ipfs:\/\/(?:ipfs\/)?(.+)$/i) || text.match(/\/ipfs\/([^?#]+)/i) || [])[1];
    if (cid && !/^https:\/\/wsrv\.nl\//.test(text)) return ["https://ipfs.filebase.io/ipfs/", "https://gateway.pinata.cloud/ipfs/", "https://ipfs.io/ipfs/"].map((g) => g + cid);
    if (/^https:\/\/wsrv\.nl\//.test(text)) return [text];
    return [text, `https://wsrv.nl/?w=64&h=64&default=1&url=${encodeURIComponent(text)}`];
  }

  window.__nextLogo = (img) => {
    const rest = (img.dataset.fallbacks || "").split(" ").filter(Boolean);
    if (!rest.length) { img.remove(); return; }
    img.dataset.fallbacks = rest.slice(1).join(" ");
    img.src = rest[0];
  };

  function tokenLogo(row) {
    const fallback = escapeHtml(Array.from(tokenName(row))[0]?.toUpperCase() || "?");
    const [first, ...rest] = logoSources(row.logo);
    const image = first ? `<img src="${escapeHtml(first)}" data-fallbacks="${escapeHtml(rest.join(" "))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="window.__nextLogo(this)">` : "";
    return `<span class="token-logo" aria-hidden="true"><span class="token-logo-fallback">${fallback}</span>${image}</span>`;
  }

  const birdeyeTokenUrl = (chain, address) => `https://birdeye.so/${encodeURIComponent(chain)}/token/${encodeURIComponent(address)}`;
  const resultFor = (address) => state.results.get(String(address).toLowerCase());

  // ---- Data loading ----

  // A relative path: the tab is served under /tabs/new-buys/ in the app. Refresh reads fresh with a POST;
  // a page load or a link gets the server's saved answer when it has one.
  function request(address, force) {
    const s = state.config.settings;
    const params = new URLSearchParams({ wallet: address, hours: s.hours, min_usd: s.min_usd, per_wallet: s.per_wallet, evm_chain: s.evm_chain });
    return force
      ? fetch("api/buys", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(Object.fromEntries(params)), cache: "no-store" })
      : fetch(`api/buys?${params}`, { cache: "no-store" });
  }

  async function fetchWallet(address, { force = false } = {}) {
    const key = address.toLowerCase();
    const cached = state.results.get(key);
    if (!force && cached?.status === "ready") return cached;
    if (cached?.status === "loading") return cached;
    state.results.set(key, { ...(cached || {}), status: "loading" });
    renderAll();
    let next;
    try {
      const response = await request(address, force);
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || `The server answered HTTP ${response.status}.`);
      next = { status: "ready", data: body, at: Date.now() };
    } catch (error) {
      const message = error instanceof TypeError ? "Could not reach this app's server." : error.message;
      next = { status: "error", error: message, data: null, at: Date.now() };
    }
    state.results.set(key, next);
    renderAll();
    return next;
  }

  async function loadAll({ force = false } = {}) {
    const token = ++state.loadToken;
    const queue = [...state.config.wallets];
    state.loading = true;
    renderControls();
    const worker = async () => {
      while (queue.length && token === state.loadToken) await fetchWallet(queue.shift().address, { force });
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    if (token !== state.loadToken) return;
    state.loading = false;
    renderControls();
    renderAll();
  }

  // ---- Rendering ----

  function feedRows() {
    const rows = [];
    for (const wallet of state.config.wallets) {
      const result = resultFor(wallet.address);
      if (result?.status !== "ready") continue;
      for (const buy of result.data.buys || []) rows.push({ wallet, chain: result.data.chain, buy });
    }
    return rows.sort((a, b) => b.buy.last_buy_at - a.buy.last_buy_at);
  }

  function renderIdentity() {
    const { config } = state;
    elements.pageTitle.textContent = config.title;
    elements.pageEyebrow.textContent = config.eyebrow || `${config.wallets.length} wallet${config.wallets.length === 1 ? "" : "s"} · last ${config.settings.hours}h`;
    elements.pageLede.textContent = config.lede || "Tokens each wallet bought in the window, newest first, with the price now.";
    document.title = `${config.title} · Birdeye Data`;
  }

  function renderForm() {
    const { config } = state;
    elements.presetSelect.innerHTML = [`<option value="">Custom list</option>`, ...state.presets.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}</option>`)].join("");
    elements.presetSelect.value = config.presetId || "";
    elements.walletInput.value = config.wallets.length ? Inputs.toText(config.wallets) : config.raw || "";
    elements.titleInput.value = config.title === Inputs.DEFAULT_TITLE ? "" : config.title;
    elements.hoursInput.value = config.settings.hours;
    elements.minUsdInput.value = config.settings.min_usd;
    elements.perWalletInput.value = config.settings.per_wallet;
    elements.evmChainSelect.value = config.settings.evm_chain;
    showFormError(config.problems);
  }

  function showFormError(problems) {
    const list = (problems || []).filter(Boolean);
    elements.formError.hidden = !list.length;
    elements.formError.textContent = list.join(" ");
  }

  function renderControls() {
    elements.loadButton.disabled = state.loading;
    elements.refreshButton.disabled = state.loading || !state.config?.wallets.length;
    elements.loadButton.textContent = state.loading ? "Loading…" : "Load buys";
  }

  function renderPageState() {
    const wallets = state.config.wallets;
    const results = wallets.map((w) => resultFor(w.address));
    const ready = results.filter((r) => r?.status === "ready").length;
    const errors = results.filter((r) => r?.status === "error").length;
    const pill = elements.pageState;
    pill.classList.remove("ready", "error");
    if (!wallets.length) pill.textContent = "No wallets";
    else if (state.loading || results.some((r) => r?.status === "loading")) pill.textContent = `Loading ${ready + errors} of ${wallets.length}`;
    else if (errors) { pill.textContent = `${ready} read · ${errors} failed`; pill.classList.add("error"); }
    else { pill.textContent = `Live · ${ready} wallet${ready === 1 ? "" : "s"}`; pill.classList.add("ready"); }
  }

  function renderMetrics(rows) {
    const { wallets, settings } = state.config;
    const ready = wallets.filter((w) => resultFor(w.address)?.status === "ready");
    const buying = new Set(rows.map((r) => r.wallet.address.toLowerCase()));
    const tokens = new Map();
    for (const r of rows) {
      const key = `${r.chain}:${r.buy.address.toLowerCase()}`;
      tokens.set(key, (tokens.get(key) || 0) + 1);
    }
    const shared = [...tokens.values()].filter((n) => n >= 2).length;
    const bought = rows.reduce((sum, r) => sum + (r.buy.buy_usd || 0), 0);
    const latest = rows[0];
    const metrics = [
      ["Tokens bought", count.format(tokens.size), shared ? `${shared} bought by 2+ wallets` : "none shared by 2+ wallets"],
      ["Wallets buying", `${buying.size} of ${wallets.length}`, `${ready.length} read · last ${settings.hours}h`],
      ["Bought", formatMoney(bought, true), `buys of ${formatMoney(settings.min_usd)} or more`],
      ["Latest buy", latest ? ago(latest.buy.last_buy_at) : "N/A", latest ? `${tokenName(latest.buy)} · ${walletName(latest.wallet)}` : "no buy yet"],
    ];
    elements.metricGrid.innerHTML = metrics.map(([label, value, note]) => `<article class="metric"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(note)}</small></article>`).join("");
    elements.summaryLine.textContent = wallets.length
      ? `${wallets.length} wallet${wallets.length === 1 ? "" : "s"}, last ${settings.hours} hours, up to ${settings.per_wallet} token${settings.per_wallet === 1 ? "" : "s"} per wallet. A wallet that failed is left out.`
      : "Add wallets above to see their buys.";
  }

  function renderFeed(rows) {
    const { settings, wallets } = state.config;
    const anyReady = wallets.some((w) => resultFor(w.address)?.status === "ready");
    elements.feedEmpty.hidden = rows.length > 0;
    if (!rows.length) {
      if (!wallets.length) { elements.feedEmptyTitle.textContent = "No wallet to read."; elements.feedEmptyText.textContent = "Paste wallets above or pick a preset."; }
      else if (!anyReady) { elements.feedEmptyTitle.textContent = state.loading ? "Reading wallets…" : "No wallet answered."; elements.feedEmptyText.textContent = state.loading ? "Buys appear as each wallet loads." : "See the Wallets table for the reason, then Try again."; }
      else { elements.feedEmptyTitle.textContent = `No buy of ${formatMoney(settings.min_usd)} or more in the last ${settings.hours} hours.`; elements.feedEmptyText.textContent = "Try a longer window or a lower minimum."; }
    }
    elements.feedBody.innerHTML = rows.map(({ wallet, chain, buy }) => {
      const change = hasNumber(buy.change_since_entry_pct) ? formatPct(buy.change_since_entry_pct) : "N/A";
      const sold = buy.sells ? `${formatMoney(buy.sell_usd, true)}<small class="cell-sub">${hasNumber(buy.sold_pct) ? `${Math.round(buy.sold_pct * 100)}% of bought` : ""}</small>` : `<span class="cell-sub">None seen</span>`;
      return `
        <tr>
          <td><div class="cell-time"><span>${escapeHtml(ago(buy.last_buy_at))}</span><small>${escapeHtml(clock(buy.last_buy_at))}</small></div></td>
          <td><div class="identity"><div class="avatar" aria-hidden="true"><span class="avatar-fallback">${escapeHtml(initials(walletName(wallet)))}</span></div><div><b>${escapeHtml(walletName(wallet))}</b><small title="${escapeHtml(wallet.address)}">${escapeHtml(CHAIN_NAMES[chain] || chain)}</small></div></div></td>
          <td><a class="feed-token" href="${birdeyeTokenUrl(chain, buy.address)}" target="_blank" rel="noreferrer" title="${escapeHtml(buy.address)}">${tokenLogo(buy)}<div><b>${escapeHtml(tokenName(buy))}</b><small>${escapeHtml(shortAddress(buy.address))}</small></div></a></td>
          <td class="numeric"><span class="money">${formatMoney(buy.buy_usd, true)}</span><small class="cell-sub">${buy.buys} buy${buy.buys === 1 ? "" : "s"}${buy.buys > 1 ? ` since ${escapeHtml(clock(buy.first_buy_at))}` : ""}</small></td>
          <td class="numeric"><span class="change">${escapeHtml(change)}</span><small class="cell-sub">${formatMoney(buy.entry_price)} → ${formatMoney(buy.price_now)}</small></td>
          <td class="numeric"><span class="money">${formatMoney(buy.market_cap, true)}</span></td>
          <td class="numeric"><span class="money">${formatMoney(buy.liquidity, true)}</span></td>
          <td class="numeric">${sold}</td>
        </tr>`;
    }).join("");
    elements.feedLine.textContent = rows.length
      ? `${rows.length} row${rows.length === 1 ? "" : "s"}, newest buy first. "Entry → now" is the first buy's price in the window against the price now; it is not the wallet's PnL.`
      : "One row per wallet and token: the latest buy in the window.";
  }

  function statusCell(wallet, result) {
    if (!result || result.status === "loading") return `<span class="status-label">Loading</span>`;
    if (result.status === "error") {
      return `<div class="status-stack"><span class="status-label error">Failed</span><button class="quiet-action" type="button" data-retry="${escapeHtml(wallet.address)}">Try again</button></div><small class="row-error">${escapeHtml(result.error)}</small>`;
    }
    const d = result.data;
    const notes = [];
    if (d.truncated) notes.push(`<span class="status-label partial" title="More than ${d.swaps_read} swaps in the window; the oldest may be missing.">Capped at ${count.format(d.swaps_read)} swaps</span>`);
    if (d.market_unavailable) notes.push(`<span class="status-label partial">Market data missing</span>`);
    if (!notes.length) notes.push(`<span class="status-label ${d.tokens_bought ? "ready" : ""}">${d.tokens_bought ? "Read" : "No buys"}</span>`);
    return `<div class="status-stack">${notes.join("")}</div>`;
  }

  function renderWallets() {
    const wallets = state.config.wallets;
    elements.walletsEmpty.hidden = wallets.length > 0;
    elements.walletBody.innerHTML = wallets.map((wallet) => {
      const result = resultFor(wallet.address);
      const d = result?.status === "ready" ? result.data : null;
      const chain = wallet.kind === "solana" ? "solana" : state.config.settings.evm_chain;
      return `
        <tr class="${result?.status === "ready" ? "" : "row-muted"}">
          <td><div class="identity"><div class="avatar" aria-hidden="true"><span class="avatar-fallback">${escapeHtml(initials(walletName(wallet)))}</span></div><div><b>${escapeHtml(walletName(wallet))}</b><small title="${escapeHtml(wallet.address)}">${escapeHtml(shortAddress(wallet.address))}</small></div></div></td>
          <td><span class="chain-cell">${escapeHtml(CHAIN_NAMES[chain] || chain)}</span></td>
          <td class="numeric"><span class="money">${d ? count.format(d.swaps_read) : "…"}</span></td>
          <td class="numeric"><span class="money">${d ? count.format(d.tokens_bought) : "…"}</span></td>
          <td>${statusCell(wallet, result)}</td>
        </tr>`;
    }).join("");
  }

  function renderAll() {
    if (!state.config) return;
    const rows = feedRows();
    renderPageState();
    renderMetrics(rows);
    renderFeed(rows);
    renderWallets();
  }

  let toastTimer;
  function showToast(message) {
    elements.toast.textContent = message;
    elements.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => elements.toast.classList.remove("show"), 2200);
  }

  // ---- Inputs ----

  function sameConfig(a, b) {
    return a.title === b.title
      && JSON.stringify(a.settings) === JSON.stringify(b.settings)
      && a.wallets.length === b.wallets.length
      && a.wallets.every((w, i) => w.address.toLowerCase() === b.wallets[i].address.toLowerCase() && w.label === b.wallets[i].label);
  }

  function applyConfig(config, search) {
    const settingsChanged = !state.config || JSON.stringify(state.config.settings) !== JSON.stringify(config.settings);
    if (settingsChanged) state.results.clear(); // other window or filters: every wallet is read again
    state.config = config;
    window.history.replaceState(null, "", `${window.location.pathname}${search}`);
    renderIdentity();
    renderForm();
    renderAll();
    loadAll();
  }

  function submitForm(event) {
    event.preventDefault();
    if (state.loading) return;
    const { wallets, problems } = Inputs.parseWallets(elements.walletInput.value);
    if (!wallets.length) {
      showFormError([problems[0] || "Paste at least one Solana or 0x wallet address."]);
      return;
    }
    const checked = Inputs.settings({
      hours: elements.hoursInput.value,
      min_usd: elements.minUsdInput.value,
      per_wallet: elements.perWalletInput.value,
      evm_chain: elements.evmChainSelect.value,
    });
    if (checked.problems.length) {
      showFormError(checked.problems.map((p) => p.replace(/; using .*$/, ".")));
      return;
    }
    const title = Inputs.ownTitle(elements.titleInput.value.replace(/\s+/g, " ").trim().slice(0, 80) || Inputs.DEFAULT_TITLE, wallets, state.presets);
    const config = { presetId: null, title, eyebrow: "", lede: "", wallets, settings: checked.values, problems };
    if (sameConfig(config, state.config)) {
      showFormError(problems);
      showToast("These wallets and settings are already on screen. Use Refresh for new buys.");
      return;
    }
    applyConfig(config, Inputs.toSearch(config));
  }

  function choosePreset() {
    const preset = state.presets.find((p) => p.id === elements.presetSelect.value);
    if (!preset || preset.id === state.config.presetId) return;
    applyConfig(Inputs.fromPreset(preset), `?preset=${encodeURIComponent(preset.id)}`);
  }

  function bindEvents() {
    elements.form.addEventListener("submit", submitForm);
    elements.presetSelect.addEventListener("change", choosePreset);
    elements.refreshButton.addEventListener("click", () => { if (!state.loading) loadAll({ force: true }); });
    elements.walletTable.addEventListener("click", (event) => {
      const retry = event.target.closest("[data-retry]");
      if (retry) fetchWallet(retry.dataset.retry, { force: true });
    });
  }

  async function init() {
    bindEvents();
    try {
      const { config, presets } = await Inputs.resolve();
      state.presets = presets;
      state.config = config;
    } catch (_error) {
      elements.pageState.textContent = "Presets unavailable";
      elements.pageState.classList.add("error");
      elements.metricGrid.innerHTML = `<div class="empty-state"><strong>The preset files could not be loaded.</strong><span>Reload the page, or open it with ?wallets=&lt;address&gt;.</span></div>`;
      return;
    }
    renderIdentity();
    renderForm();
    renderControls();
    renderAll();
    if (state.config.wallets.length) loadAll();
  }

  init();
})();
