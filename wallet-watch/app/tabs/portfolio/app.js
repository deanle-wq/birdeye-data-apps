(() => {
  "use strict";

  const DRAWER_REFRESH_MS = 30_000; // the open wallet refreshes every 30 s, as in the source drawer
  const DRAWER_MAX_AGE_MS = 15_000; // matches the server cache
  const CONCURRENCY = 2;

  const state = {
    config: null,
    presets: [],
    results: new Map(), // lower-cased address → { status, data, error, at }
    sort: { key: "value", direction: "desc" },
    loadToken: 0,
    loading: false,
    activeAddress: null,
    returnFocus: null,
    liveTimer: null,
    liveAddress: null,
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
    loadButton: $("#loadButton"),
    refreshButton: $("#refreshButton"),
    formError: $("#formError"),
    metricGrid: $("#metricGrid"),
    summaryLine: $("#summaryLine"),
    walletsLine: $("#walletsLine"),
    walletTable: $("#walletTable"),
    tableBody: $("#walletTable tbody"),
    tableEmpty: $("#tableEmpty"),
    drawerLayer: $("#drawerLayer"),
    drawer: $("#drawer"),
    drawerScrim: $("#drawerScrim"),
    drawerClose: $("#drawerClose"),
    drawerAvatar: $("#drawerAvatar"),
    drawerKind: $("#drawerKind"),
    drawerTitle: $("#drawerTitle"),
    drawerAddress: $("#drawerAddress"),
    drawerStatus: $("#drawerStatus"),
    drawerBody: $("#drawerBody"),
    toast: $("#toast"),
  };

  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const compactMoney = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
  const preciseMoney = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 4 });
  const amount = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });
  const count = new Intl.NumberFormat("en-US");

  const CHAIN_NAMES = { solana: "Solana", bsc: "BNB Chain", base: "Base", ethereum: "Ethereum" };
  const endpointDocs = {
    portfolio: "https://data.birdeye.so/docs/data-api/wallet-networth-pnl/get-wallet-v2-current-net-worth",
    metadata: "https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-meta-data-multiple",
  };

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function endpointActions(items) {
    return `<div class="endpoint-actions" aria-label="Endpoint documentation">${items.map(({ label, key }) => `<a class="endpoint-link" href="${endpointDocs[key]}" target="_blank" rel="noreferrer">${escapeHtml(label)}</a>`).join("")}</div>`;
  }

  function hasNumber(value) {
    return typeof value === "number" && Number.isFinite(value);
  }

  function formatMoney(value, compact = false) {
    if (!hasNumber(value)) return "N/A";
    if (value !== 0 && Math.abs(value) < 1) return preciseMoney.format(value);
    return (compact ? compactMoney : money).format(value);
  }

  function formatTime(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(date);
  }

  function shortAddress(address) {
    const text = String(address || "");
    return text.length > 14 ? `${text.slice(0, 6)}…${text.slice(-4)}` : text;
  }

  function initials(text) {
    const words = String(text || "").replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).filter(Boolean);
    return (words.slice(0, 2).map((part) => part[0]).join("") || "W").toUpperCase();
  }

  function tokenDisplayName(item) {
    const symbol = String(item?.symbol || "").trim();
    if (symbol && symbol.toLowerCase() !== "unknown") return symbol;
    const name = String(item?.name || "").trim();
    if (name) return name;
    return shortAddress(item?.address) || "Unlabeled token";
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

  function birdeyeWalletUrl(chain, address) {
    return `https://birdeye.so/${encodeURIComponent(chain)}/wallet-analyzer/${encodeURIComponent(address)}`;
  }

  function birdeyeTokenUrl(chain, address) {
    return `https://birdeye.so/${encodeURIComponent(chain)}/token/${encodeURIComponent(address)}`;
  }

  function walletName(wallet) {
    return wallet.label || shortAddress(wallet.address);
  }

  // ---- Per-wallet numbers, derived from /api/portfolio ----

  function summarize(result) {
    if (result?.status !== "ready") return null;
    const portfolios = Object.values(result.data.portfolios || {});
    const totals = portfolios.map((p) => p.total_value_usd).filter(hasNumber);
    let largest = null;
    for (const portfolio of portfolios) {
      for (const item of portfolio.items || []) {
        if (hasNumber(item.value_usd) && (!largest || item.value_usd > largest.value_usd)) largest = { ...item, chain: portfolio.chain };
      }
    }
    return {
      total: totals.length ? totals.reduce((sum, value) => sum + value, 0) : null,
      holdings: portfolios.reduce((sum, p) => sum + (p.items || []).length, 0),
      chains: portfolios.map((p) => p.chain),
      unavailable: result.data.unavailable || [],
      largest,
    };
  }

  function resultFor(address) {
    return state.results.get(String(address).toLowerCase());
  }

  // ---- Data loading ----

  // A page load, a link and the drawer's 30 s refresh GET (the server answers from its 15 s saved copy);
  // Refresh numbers and Try again read fresh with a POST; Read all holdings (full) is a POST the server limits per visitor.
  async function fetchWallet(address, { maxAge = Infinity, force = false, full = false } = {}) {
    const key = address.toLowerCase();
    const cached = state.results.get(key);
    if (!force && !full && cached?.status === "ready" && (cached.full || Date.now() - cached.at < maxAge)) return cached;
    if (cached?.status === "loading") return cached;
    state.results.set(key, { ...(cached || {}), status: "loading" });
    renderAll();
    let next;
    try {
      const response = force || full
        ? await fetch("api/portfolio", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: address, ...(full ? { full: true } : {}) }), cache: "no-store" })
        : await fetch(`api/portfolio?wallet=${encodeURIComponent(address)}`, { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || `The server answered HTTP ${response.status}.`);
      next = { status: "ready", data: body, at: Date.now(), full };
    } catch (error) {
      const message = error instanceof TypeError ? "Could not reach this app's server." : error.message;
      next = { status: "error", error: message, data: cached?.data || null, at: Date.now(), full: cached?.full || false };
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
      while (queue.length && token === state.loadToken) {
        const wallet = queue.shift();
        await fetchWallet(wallet.address, { force });
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    if (token !== state.loadToken) return;
    state.loading = false;
    renderControls();
    renderAll();
  }

  // ---- Rendering ----

  function renderIdentity() {
    const { config } = state;
    elements.pageTitle.textContent = config.title;
    elements.pageEyebrow.textContent = config.eyebrow || `${config.wallets.length} wallet${config.wallets.length === 1 ? "" : "s"}`;
    elements.pageLede.textContent = config.lede || "Current holdings and net worth for each wallet, valued with Birdeye Data.";
    document.title = `${config.title} · Birdeye Data`;
  }

  function renderForm() {
    const { config } = state;
    elements.presetSelect.innerHTML = [
      `<option value="">Custom list</option>`,
      ...state.presets.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}</option>`),
    ].join("");
    elements.presetSelect.value = config.presetId || "";
    elements.walletInput.value = config.wallets.length ? Inputs.toText(config.wallets) : config.raw || "";
    elements.titleInput.value = config.title === Inputs.DEFAULT_TITLE ? "" : config.title;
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
    elements.loadButton.textContent = state.loading ? "Loading…" : "Load wallets";
  }

  function renderPageState() {
    const wallets = state.config.wallets;
    const results = wallets.map((w) => resultFor(w.address));
    const ready = results.filter((r) => r?.status === "ready").length;
    const errors = results.filter((r) => r?.status === "error").length;
    const loading = results.filter((r) => r?.status === "loading").length;
    const pill = elements.pageState;
    pill.classList.remove("ready", "error");
    if (!wallets.length) {
      pill.textContent = "No wallets";
    } else if (loading || state.loading) {
      pill.textContent = `Loading ${ready + errors} of ${wallets.length}`;
    } else if (errors) {
      pill.textContent = `${ready} live · ${errors} failed`;
      pill.classList.add("error");
    } else {
      pill.textContent = `Live · ${ready} wallet${ready === 1 ? "" : "s"}`;
      pill.classList.add("ready");
    }
  }

  function renderMetrics() {
    const wallets = state.config.wallets;
    const summaries = wallets.map((w) => ({ wallet: w, summary: summarize(resultFor(w.address)) }));
    const loaded = summaries.filter((s) => s.summary);
    const totals = loaded.map((s) => s.summary.total).filter(hasNumber);
    const combined = totals.length ? totals.reduce((sum, v) => sum + v, 0) : null;
    const holdings = loaded.reduce((sum, s) => sum + s.summary.holdings, 0);
    const solana = wallets.filter((w) => w.kind === "solana").length;
    let largest = null;
    for (const { wallet, summary } of loaded) {
      if (summary.largest && (!largest || summary.largest.value_usd > largest.item.value_usd)) largest = { item: summary.largest, wallet };
    }
    const chains = new Set(loaded.flatMap((s) => s.summary.chains));
    const metrics = [
      ["Combined net worth", formatMoney(combined, true), `${loaded.length} of ${wallets.length} wallets loaded`],
      ["Wallets", count.format(wallets.length), solana === wallets.length ? "all on Solana" : `${solana} Solana · ${wallets.length - solana} 0x`],
      ["Holdings", count.format(holdings), `across ${chains.size} chain${chains.size === 1 ? "" : "s"}`],
      ["Largest holding", largest ? formatMoney(largest.item.value_usd, true) : "N/A", largest ? `${tokenDisplayName(largest.item)} · ${walletName(largest.wallet)}` : "No priced holding yet"],
    ];
    elements.metricGrid.innerHTML = metrics.map(([label, value, note]) => `
      <article class="metric"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(note)}</small></article>
    `).join("");
    elements.summaryLine.textContent = wallets.length
      ? `${wallets.length} wallet${wallets.length === 1 ? "" : "s"} added together; a wallet that failed is left out, not counted as zero.`
      : "Add wallets above to see their combined net worth.";
  }

  function sortValue(wallet, key) {
    if (key === "label") return walletName(wallet).toLowerCase();
    const summary = summarize(resultFor(wallet.address));
    if (key === "holdings") return summary ? summary.holdings : -Infinity;
    return summary && hasNumber(summary.total) ? summary.total : -Infinity;
  }

  function statusCell(wallet, result, summary) {
    if (!result || result.status === "loading") return `<span class="status-label">Loading</span>`;
    if (result.status === "error") {
      return `<div class="status-stack"><span class="status-label error">Failed</span><button class="quiet-action" type="button" data-retry="${escapeHtml(wallet.address)}">Try again</button></div>`;
    }
    if (wallet.kind === "evm" && !summary.chains.length) return `<span class="status-label partial">Solana wallets only</span>`;
    if (summary.unavailable.length) return `<span class="status-label partial">Partial · ${escapeHtml(summary.unavailable.map((c) => CHAIN_NAMES[c] || c).join(", "))} missing</span>`;
    if (!summary.holdings) return `<span class="status-label">Empty</span>`;
    return `<span class="status-label ready">Live</span>`;
  }

  function renderTable() {
    const wallets = [...state.config.wallets].sort((left, right) => {
      const a = sortValue(left, state.sort.key);
      const b = sortValue(right, state.sort.key);
      const order = typeof a === "string" ? a.localeCompare(b) : a - b;
      return state.sort.direction === "asc" ? order : -order;
    });
    elements.tableEmpty.hidden = wallets.length > 0;
    elements.tableBody.innerHTML = wallets.map((wallet) => {
      const result = resultFor(wallet.address);
      const summary = summarize(result);
      const chainText = wallet.kind === "solana"
        ? "Solana"
        : summary?.chains.length ? summary.chains.map((c) => CHAIN_NAMES[c] || c).join(", ") : "EVM";
      const largest = summary?.largest;
      const openable = result?.status === "ready";
      return `
        <tr ${openable ? `tabindex="0" data-open="${escapeHtml(wallet.address)}" aria-label="Open ${escapeHtml(walletName(wallet))} holdings"` : `class="row-muted"`}>
          <td><div class="identity"><div class="avatar" aria-hidden="true"><span class="avatar-fallback">${escapeHtml(initials(walletName(wallet)))}</span></div><div><b>${escapeHtml(walletName(wallet))}</b><small title="${escapeHtml(wallet.address)}">${escapeHtml(shortAddress(wallet.address))}</small></div></div></td>
          <td><span class="chain-cell">${escapeHtml(chainText)}</span></td>
          <td class="numeric"><span class="money">${summary ? formatMoney(summary.total, true) : "…"}</span></td>
          <td class="numeric"><span class="money">${summary ? count.format(summary.holdings) : "…"}</span></td>
          <td class="numeric">${largest ? `<div class="token-cell">${tokenLogo(largest)}<div><b>${escapeHtml(tokenDisplayName(largest))}</b><small>${formatMoney(largest.value_usd, true)}</small></div></div>` : `<span class="status-label">${summary ? "None priced" : "…"}</span>`}</td>
          <td>${statusCell(wallet, result, summary)}${result?.status === "error" ? `<small class="row-error">${escapeHtml(result.error)}</small>` : ""}</td>
        </tr>`;
    }).join("");
    elements.walletTable.querySelectorAll("th").forEach((th) => th.removeAttribute("aria-sort"));
    const activeButton = elements.walletTable.querySelector(`[data-sort="${state.sort.key}"]`);
    if (activeButton) activeButton.closest("th").setAttribute("aria-sort", state.sort.direction === "asc" ? "ascending" : "descending");
    const solana = state.config.wallets.filter((w) => w.kind === "solana").length;
    elements.walletsLine.textContent = state.config.wallets.length
      ? `${solana} Solana wallet${solana === 1 ? "" : "s"} from Birdeye${solana < state.config.wallets.length ? `; ${state.config.wallets.length - solana} 0x wallet${state.config.wallets.length - solana === 1 ? "" : "s"} without holdings (Birdeye covers Solana wallets only)` : ""}. Open a row for every holding.`
      : "Open a wallet to see every holding.";
  }

  function holdingRow(chain, item) {
    const label = tokenDisplayName(item);
    const content = `<div class="holding-main">${tokenLogo(item)}<div><b>${escapeHtml(label)}</b><small>${hasNumber(item.balance) ? amount.format(item.balance) : "Balance N/A"}</small></div></div><strong>${formatMoney(item.value_usd, true)}</strong>`;
    if (!item.address) return `<div class="holding-row">${content}</div>`;
    return `<a class="holding-row" href="${birdeyeTokenUrl(chain, item.address)}" target="_blank" rel="noreferrer" aria-label="Explore ${escapeHtml(label)} on Birdeye">${content}</a>`;
  }

  function portfolioBlock(portfolio) {
    const items = (portfolio.items || []).filter((item) => hasNumber(item.balance) || hasNumber(item.value_usd));
    return `
      <article class="portfolio-block">
        <div class="portfolio-block-head">
          <div><b>${escapeHtml(CHAIN_NAMES[portfolio.chain] || portfolio.chain)} portfolio</b><strong>${formatMoney(portfolio.total_value_usd, true)}</strong></div>
          <p>${escapeHtml(portfolio.coverage || "")} · ${escapeHtml(portfolio.source || "")}</p>
        </div>
        <div class="holding-list">${items.length ? items.map((item) => holdingRow(portfolio.chain, item)).join("") : `<div class="empty-mini">No current holding was indexed for this wallet.</div>`}</div>
      </article>`;
  }

  function renderDrawer() {
    const wallet = state.config.wallets.find((w) => w.address.toLowerCase() === state.activeAddress);
    const result = state.activeAddress ? state.results.get(state.activeAddress) : null;
    if (!wallet || !result?.data) return;
    const summary = summarize({ status: "ready", data: result.data });
    const portfolios = Object.values(result.data.portfolios || {});
    elements.drawerAvatar.innerHTML = `<span class="avatar-fallback">${escapeHtml(initials(walletName(wallet)))}</span>`;
    elements.drawerKind.textContent = wallet.kind === "solana" ? "Solana wallet" : "EVM wallet";
    elements.drawerTitle.textContent = walletName(wallet);
    elements.drawerAddress.textContent = wallet.address;
    const explore = wallet.kind === "solana"
      ? [["SOL", "solana"]]
      : summary.chains.map((chain) => [chain.toUpperCase(), chain]);
    const unavailable = summary.unavailable.length
      ? `<p class="coverage-note">${escapeHtml(summary.unavailable.map((c) => CHAIN_NAMES[c] || c).join(", "))}: the optional provider did not answer, so ${summary.unavailable.length === 1 ? "this chain is" : "these chains are"} not in the total.</p>`
      : "";
    const note = (result.data.note ? `<p class="coverage-note">${escapeHtml(result.data.note)}</p>` : "")
      + (result.data.read_all && !result.full
        ? `<p class="coverage-note">${escapeHtml(result.data.read_all)} <button class="quiet-action" type="button" data-read-all="${escapeHtml(wallet.address)}"${result.status === "loading" ? " disabled" : ""}>Read all holdings</button></p>`
        : "");
    elements.drawerBody.innerHTML = `
      <div class="drawer-metrics">
        <div class="drawer-metric"><span>Net worth</span><strong>${formatMoney(summary.total)}</strong></div>
        <div class="drawer-metric"><span>Holdings</span><strong>${count.format(summary.holdings)}</strong></div>
        <div class="drawer-metric"><span>Largest holding</span><strong>${summary.largest ? `${escapeHtml(tokenDisplayName(summary.largest))} ${formatMoney(summary.largest.value_usd, true)}` : "N/A"}</strong></div>
      </div>
      <div class="wallet-addresses">
        ${(explore.length ? explore : [["EVM", "bsc"]]).map(([tag, chain]) => `
          <div class="address-row">
            <span>${escapeHtml(tag)}</span>
            <code title="${escapeHtml(wallet.address)}">${escapeHtml(wallet.address)}</code>
            <button class="quiet-action" type="button" data-copy="${escapeHtml(wallet.address)}">Copy</button>
            <a class="quiet-action" href="${birdeyeWalletUrl(chain, wallet.address)}" target="_blank" rel="noreferrer">Explore</a>
          </div>`).join("")}
      </div>
      <section class="drawer-section">
        <div class="drawer-section-head"><div><h3>Current portfolio</h3><p>Every holding, largest first. Unpriced tokens stay listed.</p></div>${endpointActions([{ label: "View Portfolio Endpoint", key: "portfolio" }])}</div>
        ${note}${unavailable}
        <div class="portfolio-grid">${portfolios.length ? portfolios.map(portfolioBlock).join("") : `<div class="empty-mini">No holdings to show.</div>`}</div>
      </section>`;
    const live = result.status === "ready";
    elements.drawerStatus.className = `drawer-status ${live ? "live" : result.status === "error" ? "error" : ""}`;
    elements.drawerStatus.textContent = result.status === "loading"
      ? "Refreshing…"
      : result.status === "error"
        ? `Refresh failed: ${result.error} Showing the last answer.`
        : result.full
          ? `Read in full · ${formatTime(result.data.generated_at)} · not refreshed automatically`
          : `Live · ${formatTime(result.data.generated_at)} · refreshes every 30s while this tab is visible`;
  }

  function renderAll() {
    if (!state.config) return;
    renderPageState();
    renderMetrics();
    renderTable();
    if (state.activeAddress) renderDrawer();
  }

  // ---- Drawer ----

  function openDrawer(address, trigger) {
    const key = address.toLowerCase();
    if (state.results.get(key)?.status !== "ready") return;
    state.activeAddress = key;
    state.returnFocus = trigger || document.activeElement;
    renderDrawer();
    elements.drawerLayer.hidden = false;
    document.body.classList.add("no-scroll");
    elements.drawer.focus();
    state.liveAddress = address;
    startLive();
  }

  // The open wallet refreshes every 30 s, only while the browser tab is visible.
  function startLive() {
    clearInterval(state.liveTimer);
    state.liveTimer = null;
    if (!state.liveAddress || document.hidden) return;
    state.liveTimer = setInterval(() => {
      if (!document.hidden) fetchWallet(state.liveAddress, { maxAge: DRAWER_MAX_AGE_MS });
    }, DRAWER_REFRESH_MS);
  }

  document.addEventListener("visibilitychange", () => {
    if (!state.liveAddress) return;
    if (document.hidden) {
      clearInterval(state.liveTimer);
      state.liveTimer = null;
      return;
    }
    fetchWallet(state.liveAddress, { maxAge: DRAWER_MAX_AGE_MS });
    startLive();
  });

  function closeDrawer() {
    if (elements.drawerLayer.hidden) return;
    clearInterval(state.liveTimer);
    state.liveTimer = null;
    state.liveAddress = null;
    state.activeAddress = null;
    elements.drawerLayer.hidden = true;
    document.body.classList.remove("no-scroll");
    if (state.returnFocus instanceof HTMLElement && state.returnFocus.isConnected) state.returnFocus.focus();
  }

  function trapFocus(event) {
    if (event.key === "Escape") {
      closeDrawer();
      return;
    }
    if (event.key !== "Tab" || elements.drawerLayer.hidden) return;
    const focusable = [...elements.drawer.querySelectorAll("a[href], button:not([disabled]), input, select, [tabindex]:not([tabindex='-1'])")]
      .filter((node) => !node.hidden && node.getClientRects().length);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  let toastTimer;
  function showToast(message) {
    elements.toast.textContent = message;
    elements.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => elements.toast.classList.remove("show"), 2200);
  }

  async function copyAddress(value) {
    try {
      await navigator.clipboard.writeText(value);
      showToast("Wallet address copied");
    } catch (_error) {
      showToast("Could not copy automatically");
    }
  }

  // ---- Inputs ----

  function sameList(a, b) {
    return a.length === b.length && a.every((w, i) => w.address.toLowerCase() === b[i].address.toLowerCase() && w.label === b[i].label);
  }

  function applyConfig(config, search) {
    closeDrawer();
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
    const title = Inputs.ownTitle(elements.titleInput.value.replace(/\s+/g, " ").trim().slice(0, 80) || Inputs.DEFAULT_TITLE, wallets, state.presets);
    if (sameList(wallets, state.config.wallets) && title === state.config.title) {
      showFormError(problems);
      showToast("These wallets are already on screen. Use Refresh numbers for new values.");
      return;
    }
    const params = new URLSearchParams({ wallets: Inputs.toParam(wallets) });
    if (title !== Inputs.DEFAULT_TITLE) params.set("title", title);
    applyConfig({ presetId: null, title, eyebrow: "", lede: "", wallets, problems }, `?${params}`);
  }

  function choosePreset() {
    const preset = state.presets.find((p) => p.id === elements.presetSelect.value);
    if (!preset || preset.id === state.config.presetId) return;
    applyConfig(Inputs.fromPreset(preset), `?preset=${encodeURIComponent(preset.id)}`);
  }

  function bindEvents() {
    elements.form.addEventListener("submit", submitForm);
    elements.presetSelect.addEventListener("change", choosePreset);
    elements.refreshButton.addEventListener("click", () => {
      if (!state.loading) loadAll({ force: true });
    });
    elements.walletTable.addEventListener("click", (event) => {
      const retry = event.target.closest("[data-retry]");
      if (retry) {
        fetchWallet(retry.dataset.retry, { force: true });
        return;
      }
      const sortButton = event.target.closest("[data-sort]");
      if (sortButton) {
        const key = sortButton.dataset.sort;
        state.sort.direction = state.sort.key === key && state.sort.direction === "desc" ? "asc" : "desc";
        if (key === "label" && state.sort.key !== key) state.sort.direction = "asc";
        state.sort.key = key;
        renderTable();
        return;
      }
      const row = event.target.closest("tr[data-open]");
      if (row) openDrawer(row.dataset.open, row);
    });
    elements.walletTable.addEventListener("keydown", (event) => {
      const row = event.target.closest("tr[data-open]");
      if (row && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        openDrawer(row.dataset.open, row);
      }
    });
    elements.drawerBody.addEventListener("click", (event) => {
      const copy = event.target.closest("[data-copy]");
      if (copy) copyAddress(copy.dataset.copy);
      const readAll = event.target.closest("[data-read-all]");
      if (readAll) fetchWallet(readAll.dataset.readAll, { full: true });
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
      elements.metricGrid.innerHTML = `<div class="empty-state"><strong>The preset files could not be loaded.</strong><span>Reload the page, or open it with ?wallets=&lt;address&gt;.</span></div>`;
      return;
    }
    renderIdentity();
    renderForm();
    renderControls();
    renderAll();
    if (state.config.wallets.length) loadAll();
    else renderPageState();
  }

  init();
})();
