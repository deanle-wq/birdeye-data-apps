(() => {
  "use strict";

  const CONCURRENCY = 2;

  const state = {
    config: null,
    presets: [],
    pages: new Map(), // "chain|offset" → { status, data, error }
    chainState: new Map(), // chain → { status, nextOffset, hasMore, error }
    cache: new Map(), // request key → payload (pages already on screen are never fetched again)
    sort: { key: "total", direction: "desc" },
    query: "",
    filter: "all",
    active: 0, // running loadChains() calls for the current input
    loadToken: 0,
  };

  const $ = (selector) => document.querySelector(selector);
  const elements = {
    pageState: $("#pageState"),
    pageEyebrow: $("#pageEyebrow"),
    pageTitle: $("#pageTitle"),
    pageLede: $("#pageLede"),
    lockWallet: $("#lockWallet"),
    lockChains: $("#lockChains"),
    lockPeriod: $("#lockPeriod"),
    form: $("#pnlForm"),
    walletInput: $("#walletInput"),
    chainField: $("#chainField"),
    chainOptions: $("#chainOptions"),
    presetSelect: $("#presetSelect"),
    durationSelect: $("#durationSelect"),
    titleInput: $("#titleInput"),
    loadButton: $("#loadButton"),
    refreshButton: $("#refreshButton"),
    formNote: $("#formNote"),
    formError: $("#formError"),
    metricGrid: $("#metricGrid"),
    summaryLine: $("#summaryLine"),
    tokensLine: $("#tokensLine"),
    chainStatus: $("#chainStatus"),
    searchInput: $("#searchInput"),
    filterSelect: $("#filterSelect"),
    tokenTable: $("#tokenTable"),
    tableBody: $("#tokenTable tbody"),
    tableEmpty: $("#tableEmpty"),
    emptyTitle: $("#emptyTitle"),
    emptyText: $("#emptyText"),
    tableFoot: $("#tableFoot"),
    pageNote: $("#pageNote"),
    moreButton: $("#moreButton"),
    toast: $("#toast"),
  };

  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const compactMoney = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
  const preciseMoney = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 4 });
  const amount = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
  const count = new Intl.NumberFormat("en-US");
  const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1, signDisplay: "exceptZero" });

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function hasNumber(value) {
    return typeof value === "number" && Number.isFinite(value);
  }

  function formatMoney(value, compact = false) {
    if (!hasNumber(value)) return "N/A";
    if (value !== 0 && Math.abs(value) < 1) return preciseMoney.format(value);
    return (compact ? compactMoney : money).format(value);
  }

  function signedMoney(value, compact = true) {
    if (!hasNumber(value)) return "N/A";
    const text = formatMoney(Math.abs(value), compact);
    return value > 0 ? `+${text}` : value < 0 ? `−${text}` : text;
  }

  function moneyClass(value) {
    if (!hasNumber(value)) return "";
    if (value > 0) return "positive";
    if (value < 0) return "negative";
    return "";
  }

  function relativeTime(timestamp) {
    if (!timestamp) return "N/A";
    const seconds = Math.max(0, Math.round(Date.now() / 1000 - timestamp));
    if (seconds < 3600) return `${Math.max(1, Math.floor(seconds / 60))}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    if (seconds < 86400 * 60) return `${Math.floor(seconds / 86400)}d ago`;
    return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(new Date(timestamp * 1000));
  }

  function tokenDisplayName(item) {
    const symbol = String(item?.symbol || "").trim();
    if (symbol && symbol.toLowerCase() !== "unknown") return symbol;
    const name = String(item?.name || "").trim();
    return name || Inputs.shortAddress(item?.address) || "Unlabeled token";
  }

  // Token logos: IPFS links try three gateways (ipfs.io often answers 429), other hosts fall back to an image proxy,
  // and the letter mark stays underneath when every source fails.
  function logoSources(url) {
    const text = String(url || "").trim();
    if (!/^(https?|ipfs):\/\//i.test(text)) return [];
    const cid = (text.match(/^ipfs:\/\/(?:ipfs\/)?(.+)$/i) || text.match(/\/ipfs\/([^?#]+)/i) || [])[1]
      || ((text.match(/^https?:\/\/(baf[a-z0-9]{20,})\.ipfs\.[^/]+\/?([^?#]*)/i) || []).slice(1).filter(Boolean).join("/") || null);
    if (cid && !/^https:\/\/wsrv\.nl\//.test(text)) {
      return ["https://ipfs.filebase.io/ipfs/", "https://gateway.pinata.cloud/ipfs/", "https://ipfs.io/ipfs/"].map((gateway) => gateway + cid);
    }
    if (/^https:\/\/wsrv\.nl\//.test(text)) return [text];
    return [text, `https://wsrv.nl/?w=64&h=64&default=1&url=${encodeURIComponent(text)}`];
  }

  window.__nextLogo = (img) => {
    const rest = (img.dataset.fallbacks || "").split(" ").filter(Boolean);
    if (!rest.length) {
      img.remove();
      return;
    }
    img.dataset.fallbacks = rest.slice(1).join(" ");
    img.src = rest[0];
  };

  function tokenLogo(row) {
    const label = tokenDisplayName(row);
    const fallback = escapeHtml(Array.from(label)[0]?.toUpperCase() || "?");
    const [first, ...rest] = logoSources(row?.logo);
    const image = first
      ? `<img src="${escapeHtml(first)}" data-fallbacks="${escapeHtml(rest.join(" "))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="window.__nextLogo(this)">`
      : "";
    return `<span class="token-logo" aria-hidden="true"><span class="token-logo-fallback">${fallback}</span>${image}</span>`;
  }

  function birdeyeTokenUrl(chain, address) {
    return `https://birdeye.so/${encodeURIComponent(chain)}/token/${encodeURIComponent(address)}`;
  }

  function birdeyeWalletUrl(chain, address) {
    return `https://birdeye.so/${encodeURIComponent(chain)}/wallet-analyzer/${encodeURIComponent(address)}`;
  }

  // ---- Data ----

  function requestKey(chain, offset, config = state.config) {
    return [config.wallet.toLowerCase(), chain, config.duration, offset].join("|");
  }

  async function fetchPage(chain, offset, { force = false } = {}) {
    const config = state.config;
    const key = requestKey(chain, offset, config);
    if (!force && state.cache.has(key)) return state.cache.get(key);
    const params = new URLSearchParams({ wallet: config.wallet, chain, duration: config.duration, offset: String(offset) });
    // Refresh numbers reads fresh with a POST; a page load or a link gets the server's saved answer when it has one.
    const response = force
      ? await fetch("api/pnl", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(Object.fromEntries(params)), cache: "no-store" })
      : await fetch(`api/pnl?${params}`, { cache: "no-store" });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `The server answered HTTP ${response.status}.`);
    state.cache.set(key, body);
    return body;
  }

  async function loadChains(jobs, { force = false } = {}) {
    const token = state.loadToken;
    state.active += 1;
    renderControls();
    const queue = [...jobs];
    const worker = async () => {
      while (queue.length && token === state.loadToken) {
        const { chain, offset } = queue.shift();
        const current = state.chainState.get(chain) || {};
        state.chainState.set(chain, { ...current, status: "loading" });
        renderAll();
        try {
          const page = await fetchPage(chain, offset, { force });
          if (token !== state.loadToken) return;
          state.pages.set(`${chain}|${offset}`, page);
          state.chainState.set(chain, { status: "ready", nextOffset: offset + page.page_size, hasMore: page.has_more, error: null });
        } catch (error) {
          if (token !== state.loadToken) return;
          const message = error instanceof TypeError ? "Could not reach this app's server." : error.message;
          state.chainState.set(chain, { ...current, status: "error", error: message, retryOffset: offset });
        }
        renderAll();
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    if (token !== state.loadToken) return;
    state.active = Math.max(0, state.active - 1);
    renderControls();
    renderAll();
  }

  function startLoad({ force = false } = {}) {
    state.loadToken += 1;
    state.active = 0;
    state.pages.clear();
    state.chainState.clear();
    state.config.chains.forEach((chain) => state.chainState.set(chain, { status: "loading" }));
    renderAll();
    loadChains(state.config.chains.map((chain) => ({ chain, offset: 0 })), { force });
  }

  function loadMore() {
    if (state.active) return;
    const jobs = [...state.chainState.entries()]
      .filter(([, s]) => s.status === "ready" && s.hasMore)
      .map(([chain, s]) => ({ chain, offset: s.nextOffset }));
    if (jobs.length) loadChains(jobs);
  }

  function retryChain(chain) {
    const s = state.chainState.get(chain);
    if (!s || s.status !== "error") return;
    loadChains([{ chain, offset: s?.retryOffset ?? 0 }], { force: true });
  }

  /** Every token row on screen, de-duplicated by chain + address. */
  function allTokens() {
    const seen = new Set();
    const rows = [];
    for (const page of state.pages.values()) {
      for (const token of page.tokens || []) {
        const key = `${token.chain}:${token.address.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push(token);
      }
    }
    return rows;
  }

  /** Birdeye's summary per chain (first page), added together across chains. */
  function combinedSummary() {
    const summaries = [...state.pages.entries()]
      .filter(([key, page]) => key.endsWith("|0") && page.summary)
      .map(([, page]) => page.summary);
    if (!summaries.length) return null;
    const sum = (field) => {
      const values = summaries.map((s) => s[field]).filter(hasNumber);
      return values.length ? values.reduce((total, value) => total + value, 0) : null;
    };
    const wins = sum("total_win") ?? 0;
    const losses = sum("total_loss") ?? 0;
    return {
      chains: summaries.length,
      unique_tokens: sum("unique_tokens"),
      total_trade: sum("total_trade"),
      total_win: wins,
      total_loss: losses,
      win_rate: wins + losses > 0 ? wins / (wins + losses) : null,
      invested_usd: sum("invested_usd"),
      sold_usd: sum("sold_usd"),
      current_value_usd: sum("current_value_usd"),
      realized_pnl_usd: sum("realized_pnl_usd"),
      unrealized_pnl_usd: sum("unrealized_pnl_usd"),
      total_pnl_usd: sum("total_pnl_usd"),
    };
  }

  // ---- Rendering ----

  function renderIdentity() {
    const c = state.config;
    elements.pageTitle.textContent = c.title;
    elements.pageEyebrow.textContent = c.eyebrow || `${Inputs.PERIOD_NAMES[c.duration]} · ${c.kind === "solana" ? "Solana wallet" : "EVM wallet"}`;
    elements.pageLede.textContent = c.lede || "Realized and unrealized PnL for every token this wallet traded, from Birdeye Data.";
    elements.lockWallet.innerHTML = `<a href="${birdeyeWalletUrl(c.chains[0], c.wallet)}" target="_blank" rel="noreferrer" title="${escapeHtml(c.wallet)}">${escapeHtml(Inputs.shortAddress(c.wallet))}</a>`;
    elements.lockChains.textContent = c.chains.map((chain) => Inputs.CHAIN_NAMES[chain] || chain).join(", ");
    elements.lockPeriod.textContent = Inputs.PERIOD_NAMES[c.duration];
    document.title = `${c.title} · Birdeye Data`;
    // The page says it reads one wallet; when a list was pasted (here or in the app's shared box), which one.
    elements.formNote.textContent = c.note || "One wallet at a time: of a pasted list, the first is read.";
  }

  function renderChainOptions(kind, selected) {
    if (kind !== "evm") {
      elements.chainOptions.innerHTML = `<span class="chain-fixed">Solana${kind === "solana" ? "" : " for a Solana address; EVM chains for an 0x address"}</span>`;
      return;
    }
    elements.chainOptions.innerHTML = Inputs.EVM_CHAINS.map((chain) => `
      <label class="chain-option"><input type="checkbox" name="chain" value="${chain}" ${selected.includes(chain) ? "checked" : ""}><span>${escapeHtml(Inputs.CHAIN_NAMES[chain])}</span></label>`).join("");
  }

  function renderForm(raw) {
    const c = state.config;
    elements.presetSelect.innerHTML = [
      `<option value="">Custom wallet</option>`,
      ...state.presets.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}</option>`),
    ].join("");
    elements.presetSelect.value = c?.presetId || "";
    elements.durationSelect.innerHTML = Inputs.DURATIONS.map((d) => `<option value="${d}">${escapeHtml(Inputs.PERIOD_NAMES[d])}</option>`).join("");
    elements.durationSelect.value = c?.duration || (Inputs.DURATIONS.includes(raw?.duration) ? raw.duration : "all");
    elements.walletInput.value = c?.wallet || raw?.wallet || "";
    elements.titleInput.value = c?.customTitle ? c.title : "";
    const kind = Inputs.kindOf(elements.walletInput.value.trim());
    renderChainOptions(kind, c?.chains || Inputs.EVM_CHAINS);
  }

  function showFormError(message) {
    elements.formError.hidden = !message;
    elements.formError.textContent = message || "";
  }

  function renderControls() {
    const busy = state.active > 0;
    elements.loadButton.disabled = busy;
    elements.refreshButton.disabled = busy || !state.config;
    elements.moreButton.disabled = busy;
    elements.loadButton.textContent = busy ? "Loading…" : "Load PnL";
  }

  function renderPageState() {
    const states = [...state.chainState.values()];
    const pill = elements.pageState;
    pill.classList.remove("ready", "error");
    if (!state.config) {
      pill.textContent = "No wallet";
    } else if (states.some((s) => s.status === "loading")) {
      pill.textContent = "Loading";
    } else if (states.some((s) => s.status === "error")) {
      const failed = states.filter((s) => s.status === "error").length;
      pill.textContent = `${states.length - failed} live · ${failed} failed`;
      pill.classList.add("error");
    } else {
      pill.textContent = `Live · ${states.length} chain${states.length === 1 ? "" : "s"}`;
      pill.classList.add("ready");
    }
  }

  function renderMetrics() {
    const s = combinedSummary();
    const metrics = s
      ? [
          ["Total PnL", signedMoney(s.total_pnl_usd), `Invested ${formatMoney(s.invested_usd, true)} · sold ${formatMoney(s.sold_usd, true)}`, moneyClass(s.total_pnl_usd)],
          ["Realized", signedMoney(s.realized_pnl_usd), "Closed part of each position", moneyClass(s.realized_pnl_usd)],
          ["Unrealized", signedMoney(s.unrealized_pnl_usd), `Still held: ${formatMoney(s.current_value_usd, true)}`, moneyClass(s.unrealized_pnl_usd)],
          ["Win rate", hasNumber(s.win_rate) ? percent.format(s.win_rate).replace("+", "") : "N/A", `${count.format(s.total_win)} wins · ${count.format(s.total_loss)} losses · ${count.format(s.unique_tokens ?? 0)} tokens`, ""],
        ]
      : null;
    if (!metrics) {
      const loading = [...state.chainState.values()].some((x) => x.status === "loading");
      elements.metricGrid.innerHTML = loading
        ? `<div class="metric-skeleton"></div><div class="metric-skeleton"></div><div class="metric-skeleton"></div><div class="metric-skeleton"></div>`
        : `<div class="empty-state wide"><strong>No summary yet.</strong><span>Load a wallet above; a chain that failed shows its error beside the token table.</span></div>`;
    } else {
      elements.metricGrid.innerHTML = metrics.map(([label, value, note, tone]) => `
        <article class="metric"><span>${escapeHtml(label)}</span><strong class="${tone ? `money ${tone}` : ""}">${escapeHtml(value)}</strong><small>${escapeHtml(note)}</small></article>
      `).join("");
    }
    const c = state.config;
    elements.summaryLine.textContent = s
      ? `${Inputs.PERIOD_NAMES[c.duration]} on ${s.chains === 1 ? Inputs.CHAIN_NAMES[c.chains[0]] || c.chains[0] : `${s.chains} chains, added together`}; ${count.format(s.total_trade ?? 0)} trades.`
      : "Birdeye's wallet summary for the chosen period.";
  }

  function renderChainStatus() {
    elements.chainStatus.innerHTML = [...state.chainState.entries()].map(([chain, s]) => {
      const name = escapeHtml(Inputs.CHAIN_NAMES[chain] || chain);
      if (s.status === "loading") return `<span class="status-label">${name} · loading</span>`;
      if (s.status === "error") return `<span class="status-label error" title="${escapeHtml(s.error)}">${name} · failed</span><button class="quiet-action" type="button" data-retry="${chain}">Try again</button>`;
      const rows = [...state.pages.entries()].filter(([key]) => key.startsWith(`${chain}|`)).reduce((n, [, page]) => n + page.tokens.length, 0);
      return `<span class="status-label ${rows ? "ready" : ""}">${name} · ${count.format(rows)} token${rows === 1 ? "" : "s"}${s.hasMore ? "+" : ""}</span>`;
    }).join("");
  }

  function sortValue(row, key) {
    switch (key) {
      case "symbol": return tokenDisplayName(row).toLowerCase();
      case "value": return row.value_usd ?? -Infinity;
      case "invested": return row.invested_usd ?? -Infinity;
      case "sold": return row.sold_usd ?? -Infinity;
      case "realized": return row.realized_pnl_usd;
      case "unrealized": return row.unrealized_pnl_usd;
      case "trades": return row.trade_count ?? -Infinity;
      case "last": return row.last_trade_at ?? -Infinity;
      default: return row.total_pnl_usd;
    }
  }

  function visibleTokens() {
    const query = state.query.toLowerCase();
    return allTokens()
      .filter((row) => {
        if (query && ![row.symbol, row.name, row.address].join(" ").toLowerCase().includes(query)) return false;
        if (state.filter === "profit" && !(row.total_pnl_usd > 0)) return false;
        if (state.filter === "loss" && !(row.total_pnl_usd < 0)) return false;
        if (state.filter === "held" && !(row.balance > 0)) return false;
        return true;
      })
      .sort((left, right) => {
        const a = sortValue(left, state.sort.key);
        const b = sortValue(right, state.sort.key);
        const order = typeof a === "string" ? a.localeCompare(b) : a - b;
        return state.sort.direction === "asc" ? order : -order;
      });
  }

  function renderTable() {
    const rows = visibleTokens();
    const all = allTokens();
    const multiChain = state.config.chains.length > 1;
    elements.tableBody.innerHTML = rows.map((row) => `
      <tr>
        <td><a class="token-id" href="${birdeyeTokenUrl(row.chain, row.address)}" target="_blank" rel="noreferrer">${tokenLogo(row)}<span class="token-text"><span class="token-name"><b>${escapeHtml(tokenDisplayName(row))}</b>${multiChain ? `<small class="chain-tag">${escapeHtml(row.chain)}</small>` : ""}</span><small>${escapeHtml(row.name || Inputs.shortAddress(row.address))}</small></span></a></td>
        <td class="numeric"><span class="money">${formatMoney(row.value_usd, true)}</span><small class="cell-note">${!hasNumber(row.balance) ? "Balance N/A" : row.balance > 0 ? amount.format(row.balance) : "Sold out"}</small></td>
        <td class="numeric"><span class="money">${formatMoney(row.invested_usd, true)}</span></td>
        <td class="numeric"><span class="money">${formatMoney(row.sold_usd, true)}</span></td>
        <td class="numeric"><span class="money ${moneyClass(row.realized_pnl_usd)}">${signedMoney(row.realized_pnl_usd)}</span></td>
        <td class="numeric"><span class="money ${moneyClass(row.unrealized_pnl_usd)}">${signedMoney(row.unrealized_pnl_usd)}</span></td>
        <td class="numeric"><span class="money ${moneyClass(row.total_pnl_usd)}"><b>${signedMoney(row.total_pnl_usd)}</b></span>${hasNumber(row.total_pnl_percent) ? `<small class="cell-note">${percent.format(row.total_pnl_percent / 100)}</small>` : ""}</td>
        <td class="numeric"><span class="money">${hasNumber(row.trade_count) ? count.format(row.trade_count) : "N/A"}</span></td>
        <td class="numeric"><span class="cell-time">${relativeTime(row.last_trade_at)}</span></td>
      </tr>`).join("");
    const loading = [...state.chainState.values()].some((s) => s.status === "loading");
    elements.tableEmpty.hidden = rows.length > 0;
    if (!rows.length) {
      if (loading) {
        elements.emptyTitle.textContent = "Loading token PnL…";
        elements.emptyText.textContent = "Birdeye answers one page of 100 tokens per chain.";
      } else if (all.length) {
        elements.emptyTitle.textContent = "No token matches this view.";
        elements.emptyText.textContent = "Clear the search or change the filter.";
      } else if ([...state.chainState.values()].every((s) => s.status === "error")) {
        elements.emptyTitle.textContent = "Birdeye did not answer.";
        elements.emptyText.textContent = [...state.chainState.values()].map((s) => s.error).filter(Boolean)[0] || "Try again in a few seconds.";
      } else {
        elements.emptyTitle.textContent = "No token PnL for this wallet.";
        elements.emptyText.textContent = `Birdeye found no trades for this period on ${state.config.chains.map((c) => Inputs.CHAIN_NAMES[c]).join(", ")}. Try a longer period or another chain.`;
      }
    }
    elements.tokenTable.querySelectorAll("th").forEach((th) => th.removeAttribute("aria-sort"));
    const active = elements.tokenTable.querySelector(`[data-sort="${state.sort.key}"]`);
    if (active) active.closest("th").setAttribute("aria-sort", state.sort.direction === "asc" ? "ascending" : "descending");

    const more = [...state.chainState.values()].some((s) => s.status === "ready" && s.hasMore);
    const s = combinedSummary();
    elements.tableFoot.hidden = !all.length;
    elements.moreButton.hidden = !more;
    elements.pageNote.textContent = `${count.format(all.length)} token${all.length === 1 ? "" : "s"} loaded${s && hasNumber(s.unique_tokens) ? ` · Birdeye counts ${count.format(s.unique_tokens)} traded in this period` : ""}${more ? " · more pages available" : ""}.`;
    const winners = all.filter((r) => r.total_pnl_usd > 0).length;
    elements.tokensLine.textContent = all.length
      ? `${count.format(winners)} of ${count.format(all.length)} loaded tokens in profit. Total PnL is realized plus unrealized.`
      : "Total PnL is realized plus unrealized.";
  }

  function renderAll() {
    if (!state.config) {
      renderPageState();
      return;
    }
    renderPageState();
    renderMetrics();
    renderChainStatus();
    renderTable();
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
    return a && b && a.wallet.toLowerCase() === b.wallet.toLowerCase() && a.duration === b.duration
      && a.chains.join(",") === b.chains.join(",") && a.title === b.title;
  }

  function applyConfig(config, search) {
    state.config = config;
    window.history.replaceState(null, "", `${window.location.pathname}${search}`);
    showFormError("");
    renderIdentity();
    renderForm();
    startLoad();
  }

  function submitForm(event) {
    event.preventDefault();
    if (state.active) return;
    const chains = [...elements.chainOptions.querySelectorAll("input[name=chain]:checked")].map((input) => input.value);
    const kind = Inputs.kindOf(elements.walletInput.value.trim());
    if (kind === "evm" && elements.chainOptions.querySelector("input[name=chain]") && !chains.length) {
      showFormError("Tick at least one chain for an 0x wallet.");
      return;
    }
    const { config, error } = Inputs.build({
      wallet: elements.walletInput.value,
      chains,
      duration: elements.durationSelect.value,
      title: elements.titleInput.value,
    });
    if (error) {
      showFormError(error);
      return;
    }
    const next = { ...Inputs.ownTitle(config, state.presets), presetId: null, eyebrow: "", lede: "" };
    if (sameConfig(next, state.config)) {
      showFormError("");
      showToast("This wallet is already on screen. Use Refresh numbers for new values.");
      return;
    }
    applyConfig(next, Inputs.toSearch(next));
  }

  function choosePreset() {
    const preset = state.presets.find((p) => p.id === elements.presetSelect.value);
    if (!preset || preset.id === state.config?.presetId) return;
    const { config, error } = Inputs.fromPreset(preset);
    if (error) {
      showFormError(error);
      return;
    }
    applyConfig(config, `?preset=${encodeURIComponent(preset.id)}`);
  }

  function bindEvents() {
    elements.form.addEventListener("submit", submitForm);
    elements.presetSelect.addEventListener("change", choosePreset);
    elements.walletInput.addEventListener("input", () => {
      const kind = Inputs.kindOf(elements.walletInput.value.trim());
      const current = [...elements.chainOptions.querySelectorAll("input[name=chain]")];
      if (kind === "evm" && !current.length) renderChainOptions("evm", state.config?.kind === "evm" ? state.config.chains : Inputs.EVM_CHAINS);
      if (kind !== "evm" && (current.length || kind === "solana")) renderChainOptions(kind, []);
    });
    elements.refreshButton.addEventListener("click", () => {
      if (!state.active && state.config) startLoad({ force: true });
    });
    elements.moreButton.addEventListener("click", loadMore);
    elements.chainStatus.addEventListener("click", (event) => {
      const retry = event.target.closest("[data-retry]");
      if (retry) retryChain(retry.dataset.retry);
    });
    elements.searchInput.addEventListener("input", (event) => {
      state.query = event.target.value.trim();
      renderTable();
    });
    elements.filterSelect.addEventListener("change", (event) => {
      state.filter = event.target.value;
      renderTable();
    });
    elements.tokenTable.addEventListener("click", (event) => {
      const sortButton = event.target.closest("[data-sort]");
      if (!sortButton) return;
      const key = sortButton.dataset.sort;
      if (state.sort.key === key) state.sort.direction = state.sort.direction === "desc" ? "asc" : "desc";
      else state.sort = { key, direction: key === "symbol" ? "asc" : "desc" };
      renderTable();
    });
  }

  async function init() {
    bindEvents();
    let resolved;
    try {
      resolved = await Inputs.resolve();
    } catch (_error) {
      elements.pageState.textContent = "Presets unavailable";
      elements.pageState.classList.add("error");
      elements.metricGrid.innerHTML = `<div class="empty-state wide"><strong>The preset files could not be loaded.</strong><span>Reload the page, or open it with ?wallet=&lt;address&gt;.</span></div>`;
      return;
    }
    state.presets = resolved.presets;
    state.config = resolved.config;
    renderForm(resolved.raw);
    renderControls();
    if (!state.config) {
      showFormError(resolved.error);
      renderPageState();
      elements.metricGrid.innerHTML = `<div class="empty-state wide"><strong>Nothing loaded.</strong><span>Fix the wallet above and press Load PnL.</span></div>`;
      elements.tableEmpty.hidden = false;
      elements.emptyTitle.textContent = "No wallet loaded.";
      elements.emptyText.textContent = resolved.error || "Enter a wallet above.";
      return;
    }
    renderIdentity();
    startLoad();
  }

  init();
})();
