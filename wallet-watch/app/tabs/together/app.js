(() => {
  "use strict";

  const state = {
    config: null,
    presets: [],
    result: null, // { status: "loading" | "ready" | "error" | "needs_run", data, error }
    follow: new Map(), // "wallet:token:t0" → { status, data, error }
    activeKey: null,
    returnFocus: null,
    loadToken: 0,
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
    minWalletsInput: $("#minWalletsInput"),
    evmChainSelect: $("#evmChainSelect"),
    loadButton: $("#loadButton"),
    refreshButton: $("#refreshButton"),
    formError: $("#formError"),
    metricGrid: $("#metricGrid"),
    summaryLine: $("#summaryLine"),
    tokenTable: $("#tokenTable"),
    tokenBody: $("#tokenTable tbody"),
    tokensLine: $("#tokensLine"),
    tokensEmpty: $("#tokensEmpty"),
    tokensEmptyTitle: $("#tokensEmptyTitle"),
    tokensEmptyText: $("#tokensEmptyText"),
    walletTable: $("#walletTable"),
    walletBody: $("#walletTable tbody"),
    drawerLayer: $("#drawerLayer"),
    drawer: $("#drawer"),
    drawerScrim: $("#drawerScrim"),
    drawerClose: $("#drawerClose"),
    drawerLogo: $("#drawerLogo"),
    drawerKind: $("#drawerKind"),
    drawerTitle: $("#drawerTitle"),
    drawerAddress: $("#drawerAddress"),
    drawerBody: $("#drawerBody"),
    toast: $("#toast"),
  };

  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const compactMoney = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
  const preciseMoney = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumSignificantDigits: 4 });
  const count = new Intl.NumberFormat("en-US");
  const CHAIN_NAMES = { solana: "Solana", bsc: "BNB Chain", base: "Base", ethereum: "Ethereum" };
  const STATES = { forming: "Forming", crowding: "Crowding", extended: "Extended", handoff_observed: "Handoff" };
  const VERDICTS = { sold: "Sold into the buying", trim: "Trimmed", hold: "Held" };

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
    return `${value > 0 ? "+" : ""}${Math.abs(value) >= 1000 ? count.format(Math.round(value)) : value.toFixed(1)}%`;
  }

  function duration(minutes) {
    if (!hasNumber(minutes)) return "N/A";
    if (minutes < 1) return "<1m";
    if (minutes < 60) return `${Math.floor(minutes)}m`;
    if (minutes < 1440) return `${Math.floor(minutes / 60)}h ${Math.floor(minutes % 60)}m`;
    return `${Math.floor(minutes / 1440)}d ${Math.floor((minutes % 1440) / 60)}h`;
  }

  const ago = (ts) => `${duration((Date.now() / 1000 - ts) / 60)} ago`;
  const clock = (ts) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(ts * 1000));

  function shortAddress(address) {
    const text = String(address || "");
    return text.length > 14 ? `${text.slice(0, 6)}…${text.slice(-4)}` : text;
  }

  function initials(text) {
    const words = String(text || "").replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).filter(Boolean);
    return (words.slice(0, 2).map((part) => part[0]).join("") || "W").toUpperCase();
  }

  const walletName = (w) => w.label || shortAddress(w.address);
  const tokenName = (row) => (row.symbol && row.symbol.toLowerCase() !== "unknown" ? row.symbol : row.name || shortAddress(row.address));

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

  const statePills = (row) => Object.entries({ handoff_observed: row.flags.handoff_observed, extended: row.flags.extended, crowding: row.flags.crowding })
    .filter(([, on]) => on).map(([key]) => key).concat(row.state === "forming" ? ["forming"] : [])
    .map((key) => `<span class="state-pill ${key}">${STATES[key]}</span>`).join("");

  const birdeyeTokenUrl = (chain, address) => `https://birdeye.so/${encodeURIComponent(chain)}/token/${encodeURIComponent(address)}`;
  const rowKey = (row) => `${row.chain}:${row.address.toLowerCase()}`;
  const followKey = (wallet, row) => `${wallet.address.toLowerCase()}:${row.address.toLowerCase()}:${wallet.ts}`;

  // ---- Data loading ----

  // A preset or a link asks the server for a saved answer (GET). Only the Find shared buys and Refresh buttons
  // start a new read (POST): a list read is a wide job, limited per visitor each hour.
  async function load({ run = false } = {}) {
    const token = ++state.loadToken;
    const s = state.config.settings;
    state.result = { status: "loading", data: state.result?.data || null };
    renderAll();
    const inputs = { wallets: Inputs.toParam(state.config.wallets), hours: s.hours, min_usd: s.min_usd, min_wallets: s.min_wallets, evm_chain: s.evm_chain };
    let next;
    try {
      const response = run
        ? await fetch("api/together", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(inputs), cache: "no-store" })
        : await fetch(`api/together?${state.config.presetId ? new URLSearchParams({ preset: state.config.presetId }) : new URLSearchParams(inputs)}`, { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (response.status === 409 && body.needs_run) {
        if (token !== state.loadToken) return;
        state.result = { status: "needs_run", error: body.error, data: null };
        renderAll();
        return;
      }
      if (!response.ok) throw new Error(body.error || `The server answered HTTP ${response.status}.`);
      next = { status: "ready", data: body };
    } catch (error) {
      next = { status: "error", error: error instanceof TypeError ? "Could not reach this app's server." : error.message, data: null };
    }
    if (token !== state.loadToken) return;
    state.result = next;
    renderAll();
  }

  async function loadFollow(wallet, row) {
    const key = followKey(wallet, row);
    if (state.follow.get(key)?.status === "loading" || state.follow.get(key)?.status === "ready") return;
    state.follow.set(key, { status: "loading" });
    renderDrawer();
    const params = new URLSearchParams({ wallet: wallet.address, token: row.address, t0: wallet.ts, evm_chain: state.config.settings.evm_chain });
    try {
      const response = await fetch(`api/follow?${params}`, { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || `The server answered HTTP ${response.status}.`);
      state.follow.set(key, { status: "ready", data: body });
    } catch (error) {
      state.follow.set(key, { status: "error", error: error instanceof TypeError ? "Could not reach this app's server." : error.message });
    }
    renderDrawer();
  }

  // ---- Rendering ----

  function renderIdentity() {
    const { config } = state;
    elements.pageTitle.textContent = config.title;
    elements.pageEyebrow.textContent = config.eyebrow || `${config.wallets.length} wallets · last ${config.settings.hours}h`;
    elements.pageLede.textContent = config.lede || "Tokens two or more of these wallets bought, who entered first, and how far price ran before each entry.";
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
    elements.minWalletsInput.value = config.settings.min_wallets;
    elements.evmChainSelect.value = config.settings.evm_chain;
    showFormError(config.problems);
  }

  function showFormError(problems) {
    const list = (problems || []).filter(Boolean);
    elements.formError.hidden = !list.length;
    elements.formError.textContent = list.join(" ");
  }

  function renderPageState() {
    const r = state.result;
    const pill = elements.pageState;
    pill.classList.remove("ready", "error");
    const loading = r?.status === "loading";
    elements.loadButton.disabled = loading;
    elements.refreshButton.disabled = loading || state.config.wallets.length < 2;
    elements.loadButton.textContent = loading ? "Reading wallets…" : "Find shared buys";
    if (state.config.wallets.length < 2) pill.textContent = "Needs 2+ wallets";
    else if (!r || loading) pill.textContent = `Reading ${state.config.wallets.length} wallets`;
    else if (r.status === "error") { pill.textContent = "Failed"; pill.classList.add("error"); }
    else if (r.status === "needs_run") pill.textContent = "Press Find shared buys";
    else {
      const c = r.data.coverage;
      pill.textContent = `${r.data.saved ? "Saved" : "Live"} · ${c.wallets_ok} of ${c.wallets_queried} wallets`;
      pill.classList.add(c.wallets_ok === c.wallets_queried ? "ready" : "error");
    }
  }

  function renderMetrics() {
    const d = state.result?.status === "ready" ? state.result.data : null;
    const s = state.config.settings;
    if (!d) {
      elements.metricGrid.innerHTML = state.result?.status === "error"
        ? `<div class="empty-state wide"><strong>Could not read the wallets.</strong><span>${escapeHtml(state.result.error)}</span><button class="quiet-action" type="button" data-reload>Try again</button></div>`
        : state.result?.status === "needs_run"
        ? `<div class="empty-state wide"><strong>Not read yet.</strong><span>${escapeHtml(state.result.error)}</span><button class="quiet-action" type="button" data-reload>Find shared buys</button></div>`
        : `<div class="metric-skeleton"></div><div class="metric-skeleton"></div><div class="metric-skeleton"></div><div class="metric-skeleton"></div>`;
      elements.summaryLine.textContent = `${state.config.wallets.length} wallets, last ${s.hours} hours.`;
      return;
    }
    const t = d.totals;
    const c = d.coverage;
    const metrics = [
      ["Bought together", count.format(t.together_tokens), `of ${count.format(t.tokens_touched)} tokens traded · ${s.min_wallets}+ wallets each`],
      ["Median price since #1", formatPct(t.median_drift_pct), "price now against the first wallet's entry"],
      ["Wallets read", `${c.wallets_ok} of ${c.wallets_queried}`, `${c.wallets_active} traded · ${c.wallets_truncated} capped · ${c.calls} calls`],
      ["States", `${t.handoff_count} handoff`, `${t.crowding_count} crowding · ${t.extended_count} extended · ${t.forming_count} forming`],
    ];
    elements.metricGrid.innerHTML = metrics.map(([label, value, note]) => `<article class="metric"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(note)}</small></article>`).join("");
    elements.summaryLine.textContent = `Last ${s.hours} hours, trades of ${formatMoney(s.min_usd)} or more. Evidence completeness ${Math.round(d.confidence.value * 100)}%: share of wallets read in full, not a prediction.`;
  }

  function renderTokens() {
    const d = state.result?.status === "ready" ? state.result.data : null;
    const rows = d?.consensus || [];
    elements.tokensEmpty.hidden = rows.length > 0 || !d;
    if (d && !rows.length) {
      elements.tokensEmptyTitle.textContent = `No token was bought by ${state.config.settings.min_wallets} of these wallets in the last ${state.config.settings.hours} hours.`;
      elements.tokensEmptyText.textContent = "Try a longer window, a lower minimum, or more wallets.";
    }
    elements.tokenBody.innerHTML = rows.map((row) => {
      const first = row.sequence[0];
      return `
        <tr tabindex="0" data-open="${escapeHtml(rowKey(row))}" aria-label="Open ${escapeHtml(tokenName(row))}: entry order">
          <td><div class="feed-token">${tokenLogo(row)}<div><b>${escapeHtml(tokenName(row))}</b><small>${escapeHtml(CHAIN_NAMES[row.chain] || row.chain)} · ${escapeHtml(shortAddress(row.address))}</small></div></div></td>
          <td class="numeric"><span class="money">${row.wallet_count}</span><small class="cell-sub">${row.exited_count} sold some</small></td>
          <td><div class="cell-time"><span>${escapeHtml(walletName(first))}</span><small>${escapeHtml(ago(row.first_entry_ts))}</small></div></td>
          <td class="numeric"><span class="change">${escapeHtml(duration(row.entry_spread_hours * 60))}</span></td>
          <td class="numeric"><span class="change">${escapeHtml(formatPct(row.price_drift_pct))}</span></td>
          <td class="numeric"><span class="money">${formatMoney(row.buy_usd, true)}</span><small class="cell-sub">sold ${formatMoney(row.sell_usd, true)}</small></td>
          <td class="numeric"><span class="money">${formatMoney(row.market_cap, true)}</span></td>
          <td><div class="state-stack">${statePills(row)}</div></td>
        </tr>`;
    }).join("");
    if (d) {
      const enriched = d.coverage.enriched < rows.length ? ` Price and market cap for the top ${d.coverage.enriched}.` : "";
      elements.tokensLine.textContent = rows.length ? `${rows.length} token${rows.length === 1 ? "" : "s"}, most wallets first.${enriched} Open one for the entry order and the follow-through.` : "Most wallets first.";
    }
  }

  function renderWallets() {
    const d = state.result?.status === "ready" ? state.result.data : null;
    const byAddress = new Map((d?.wallets || []).map((w) => [w.address.toLowerCase(), w]));
    const list = d ? d.wallets : state.config.wallets.map((w) => ({ ...w, chain: w.kind === "solana" ? "solana" : state.config.settings.evm_chain }));
    elements.walletBody.innerHTML = list.map((w) => {
      const r = byAddress.get(w.address.toLowerCase());
      let status = `<span class="status-label">${state.result?.status === "loading" ? "Loading" : "Not read"}</span>`;
      if (r?.status === "failed") status = `<div class="status-stack"><span class="status-label error">Failed</span></div><small class="row-error">${escapeHtml(r.error)}</small>`;
      else if (r?.truncated) status = `<span class="status-label partial" title="More swaps than the page cap; the oldest may be missing.">Capped at ${count.format(r.swaps_read)} swaps</span>`;
      else if (r) status = `<span class="status-label ${r.buys ? "ready" : ""}">${r.buys ? "Read" : "No buys"}</span>`;
      return `
        <tr class="${r?.status === "ok" ? "" : "row-muted"}">
          <td><div class="identity"><div class="avatar" aria-hidden="true"><span class="avatar-fallback">${escapeHtml(initials(walletName(w)))}</span></div><div><b>${escapeHtml(walletName(w))}</b><small title="${escapeHtml(w.address)}">${escapeHtml(shortAddress(w.address))}</small></div></div></td>
          <td><span class="chain-cell">${escapeHtml(CHAIN_NAMES[w.chain] || w.chain)}</span></td>
          <td class="numeric"><span class="money">${r ? count.format(r.swaps_read) : "…"}</span></td>
          <td class="numeric"><span class="money">${r ? `${r.buys} / ${r.sells}` : "…"}</span></td>
          <td class="numeric"><span class="money">${r ? r.together_count : "…"}</span></td>
          <td class="numeric"><span class="money">${r ? r.first_mover_count : "…"}</span></td>
          <td>${status}</td>
        </tr>`;
    }).join("");
  }

  function followBlock(wallet, row) {
    const f = state.follow.get(followKey(wallet, row));
    if (!f) return `<button class="quiet-action" type="button" data-follow="${escapeHtml(wallet.address)}">Follow-through</button>`;
    if (f.status === "loading") return `<span class="status-label">Reading 30 minutes of trades…</span>`;
    if (f.status === "error") return `<span class="status-label error">Failed</span> <button class="quiet-action" type="button" data-follow-retry="${escapeHtml(wallet.address)}">Try again</button><small class="row-error">${escapeHtml(f.error)}</small>`;
    const d = f.data;
    const max = Math.max(1, ...d.buckets.map((b) => b.buy_usd));
    const bars = d.buckets.map((b) => `<i style="height:${Math.max(2, Math.round((b.buy_usd / max) * 100))}%" class="${b.leader_sell_usd > 0 ? "sold" : ""}" title="Minute ${b.minute + 1}: ${formatMoney(b.buy_usd)} bought by ${b.buyers} wallet${b.buyers === 1 ? "" : "s"}${b.leader_sell_usd > 0 ? `; this wallet sold ${formatMoney(b.leader_sell_usd)}` : ""}"></i>`).join("");
    const verdict = d.verdict
      ? `<span class="verdict ${d.verdict}">${VERDICTS[d.verdict]}</span> sold ${Math.round(d.leader.sold_pct * 100)}% of the position${d.live ? " so far" : ""}`
      : `<span class="status-label partial">Buy not found in the token feed</span>`;
    const notes = [d.live ? `Window still open: ${d.minutes_covered} of 30 minutes.` : "", d.tail.truncated ? `Busy token: read capped at ${d.tail.pages} pages, the buying is a lower bound.` : ""].filter(Boolean).join(" ");
    return `
      <div class="follow">
        <div class="follow-line">${verdict}</div>
        <div class="follow-stats">
          <span><b>${count.format(d.tail.buyers)}</b> wallets bought after</span>
          <span><b>${formatMoney(d.tail.buy_usd, true)}</b> bought · ${formatMoney(d.tail.sell_usd, true)} sold</span>
          ${d.buyers_before_exit !== null ? `<span><b>${d.buyers_before_exit}</b> bought before it sold half</span>` : ""}
        </div>
        <div class="follow-bars" aria-label="Buying by other wallets per minute over 30 minutes; marked minutes are when this wallet sold">${bars}</div>
        ${notes ? `<p class="coverage-note">${escapeHtml(notes)}</p>` : ""}
      </div>`;
  }

  function renderDrawer() {
    if (!state.activeKey) return;
    const row = (state.result?.data?.consensus || []).find((r) => rowKey(r) === state.activeKey);
    if (!row) { closeDrawer(); return; }
    elements.drawerLogo.innerHTML = tokenLogo(row);
    elements.drawerKind.textContent = `${CHAIN_NAMES[row.chain] || row.chain} token · ${row.wallet_count} wallets`;
    elements.drawerTitle.textContent = tokenName(row);
    elements.drawerAddress.textContent = row.address;
    const first = row.sequence[0];
    elements.drawerBody.innerHTML = `
      <div class="drawer-metrics">
        <div class="drawer-metric"><span>Price since #1</span><strong>${escapeHtml(formatPct(row.price_drift_pct))}</strong></div>
        <div class="drawer-metric"><span>Entry spread</span><strong>${escapeHtml(duration(row.entry_spread_hours * 60))}</strong></div>
        <div class="drawer-metric"><span>Market cap · liquidity</span><strong>${formatMoney(row.market_cap, true)} · ${formatMoney(row.liquidity, true)}</strong></div>
      </div>
      <div class="state-stack">${statePills(row)}</div>
      <div class="wallet-addresses">
        <div class="address-row"><span>${escapeHtml(row.chain === "solana" ? "SOL" : row.chain.toUpperCase())}</span><code>${escapeHtml(row.address)}</code><button class="quiet-action" type="button" data-copy="${escapeHtml(row.address)}">Copy</button><a class="quiet-action" href="${birdeyeTokenUrl(row.chain, row.address)}" target="_blank" rel="noreferrer">Explore</a></div>
      </div>
      <section class="drawer-section">
        <div class="drawer-section-head"><div><h3>Entry order</h3><p>Each wallet's first buy in the window. "Ran before entry" is its entry price against ${escapeHtml(walletName(first))}'s.</p></div></div>
        <ol class="sequence">
          ${row.sequence.map((w, i) => `
            <li>
              <div class="sequence-head">
                <span class="sequence-rank">#${i + 1}</span>
                <div class="identity"><div class="avatar" aria-hidden="true"><span class="avatar-fallback">${escapeHtml(initials(walletName(w)))}</span></div><div><b>${escapeHtml(walletName(w))}</b><small title="${escapeHtml(w.address)}">${escapeHtml(clock(w.ts))}${i ? ` · ${escapeHtml(duration(w.minutes_after_first))} after #1` : ""}</small></div></div>
                <div class="sequence-nums"><span>Ran before entry <b>${i ? escapeHtml(formatPct(w.ran_before_entry_pct)) : "first in"}</b></span><span>Bought <b>${formatMoney(w.usd, true)}</b></span><span>${w.exited ? "Sold some in window" : "No sell seen"}</span></div>
              </div>
              <div class="sequence-follow">${followBlock(w, row)}</div>
            </li>`).join("")}
        </ol>
      </section>`;
  }

  function renderAll() {
    if (!state.config) return;
    renderPageState();
    renderMetrics();
    renderTokens();
    renderWallets();
    renderDrawer();
  }

  // ---- Drawer ----

  function openDrawer(key, trigger) {
    state.activeKey = key;
    state.returnFocus = trigger || document.activeElement;
    renderDrawer();
    elements.drawerLayer.hidden = false;
    document.body.classList.add("no-scroll");
    elements.drawer.focus();
  }

  function closeDrawer() {
    if (elements.drawerLayer.hidden) return;
    state.activeKey = null;
    elements.drawerLayer.hidden = true;
    document.body.classList.remove("no-scroll");
    if (state.returnFocus instanceof HTMLElement && state.returnFocus.isConnected) state.returnFocus.focus();
  }

  function trapFocus(event) {
    if (event.key === "Escape") { closeDrawer(); return; }
    if (event.key !== "Tab" || elements.drawerLayer.hidden) return;
    const focusable = [...elements.drawer.querySelectorAll("a[href], button:not([disabled]), [tabindex]:not([tabindex='-1'])")].filter((n) => n.getClientRects().length);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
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
    return a.title === b.title && JSON.stringify(a.settings) === JSON.stringify(b.settings) && a.wallets.length === b.wallets.length
      && a.wallets.every((w, i) => w.address.toLowerCase() === b.wallets[i].address.toLowerCase() && w.label === b.wallets[i].label);
  }

  // run: the Find shared buys button (a POST read); a preset or a page load asks for a saved answer.
  function applyConfig(config, search, { run = false } = {}) {
    closeDrawer();
    state.config = config;
    state.result = null;
    window.history.replaceState(null, "", `${window.location.pathname}${search}`);
    renderIdentity();
    renderForm();
    renderAll();
    if (config.wallets.length >= 2) load({ run });
  }

  function submitForm(event) {
    event.preventDefault();
    if (state.result?.status === "loading") return;
    const { wallets, problems } = Inputs.parseWallets(elements.walletInput.value);
    if (wallets.length < 2) {
      showFormError([problems[0] || "Paste at least two different Solana or 0x wallet addresses."]);
      return;
    }
    const checked = Inputs.settings({ hours: elements.hoursInput.value, min_usd: elements.minUsdInput.value, min_wallets: elements.minWalletsInput.value, evm_chain: elements.evmChainSelect.value });
    const extra = checked.values.min_wallets > wallets.length ? [`Minimum wallets (${checked.values.min_wallets}) is more than the ${wallets.length} wallets in the list.`] : [];
    if (checked.problems.length || extra.length) {
      showFormError([...checked.problems.map((p) => p.replace(/; using .*$/, ".")), ...extra]);
      return;
    }
    const title = Inputs.ownTitle(elements.titleInput.value.replace(/\s+/g, " ").trim().slice(0, 80) || Inputs.DEFAULT_TITLE, wallets, state.presets);
    const config = { presetId: null, title, eyebrow: "", lede: "", wallets, settings: checked.values, problems };
    if (sameConfig(config, state.config) && state.result?.status === "ready") {
      showFormError(problems);
      showToast("These wallets and settings are already on screen. Use Refresh for new trades.");
      return;
    }
    applyConfig(config, Inputs.toSearch(config), { run: true });
  }

  function choosePreset() {
    const preset = state.presets.find((p) => p.id === elements.presetSelect.value);
    if (!preset || preset.id === state.config.presetId) return;
    applyConfig(Inputs.fromPreset(preset), `?preset=${encodeURIComponent(preset.id)}`);
  }

  function bindEvents() {
    elements.form.addEventListener("submit", submitForm);
    elements.presetSelect.addEventListener("change", choosePreset);
    elements.refreshButton.addEventListener("click", () => { if (state.result?.status !== "loading") load({ run: true }); });
    elements.metricGrid.addEventListener("click", (event) => { if (event.target.closest("[data-reload]")) load({ run: true }); });
    elements.tokenTable.addEventListener("click", (event) => {
      const row = event.target.closest("tr[data-open]");
      if (row) openDrawer(row.dataset.open, row);
    });
    elements.tokenTable.addEventListener("keydown", (event) => {
      const row = event.target.closest("tr[data-open]");
      if (row && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); openDrawer(row.dataset.open, row); }
    });
    elements.drawerBody.addEventListener("click", (event) => {
      const copy = event.target.closest("[data-copy]");
      if (copy) { navigator.clipboard.writeText(copy.dataset.copy).then(() => showToast("Token address copied"), () => showToast("Could not copy automatically")); return; }
      const button = event.target.closest("[data-follow], [data-follow-retry]");
      if (!button) return;
      const row = (state.result?.data?.consensus || []).find((r) => rowKey(r) === state.activeKey);
      const address = button.dataset.follow || button.dataset.followRetry;
      const wallet = row?.sequence.find((w) => w.address === address);
      if (!wallet) return;
      if (button.dataset.followRetry) state.follow.delete(followKey(wallet, row));
      loadFollow(wallet, row);
    });
    elements.drawerClose.addEventListener("click", closeDrawer);
    elements.drawerScrim.addEventListener("click", closeDrawer);
    elements.drawer.addEventListener("keydown", trapFocus);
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
      elements.metricGrid.innerHTML = `<div class="empty-state"><strong>The preset files could not be loaded.</strong><span>Reload the page, or open it with ?wallets=&lt;address&gt;,&lt;address&gt;.</span></div>`;
      return;
    }
    renderIdentity();
    renderForm();
    renderAll();
    if (state.config.wallets.length >= 2) load();
    else showFormError([...(state.config.problems || []), "Bought together needs at least two different wallets."]);
  }

  init();
})();
