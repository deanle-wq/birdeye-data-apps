(() => {
  "use strict";

  const state = { config: null, presets: [], data: null, error: null, loading: false, cache: new Map(), shownKey: null, query: "", filter: "all" };
  const $ = (id) => document.getElementById(id);
  const el = {
    pageState: $("pageState"), pageEyebrow: $("pageEyebrow"), pageTitle: $("pageTitle"), pageLede: $("pageLede"),
    lockWallet: $("lockWallet"), lockActive: $("lockActive"),
    form: $("devForm"), walletInput: $("walletInput"), checkInput: $("checkInput"), liquidityInput: $("liquidityInput"),
    presetSelect: $("presetSelect"), titleInput: $("titleInput"), loadButton: $("loadButton"), refreshButton: $("refreshButton"),
    formError: $("formError"), formNote: $("formNote"), coverageNote: $("coverageNote"), metricGrid: $("metricGrid"),
    tickersPanel: $("tickersPanel"), tickerChips: $("tickerChips"), launchpadChips: $("launchpadChips"),
    tokensLine: $("tokensLine"), searchInput: $("searchInput"), filterSelect: $("filterSelect"),
    tableBody: document.querySelector("#tokenTable tbody"), tableEmpty: $("tableEmpty"), emptyTitle: $("emptyTitle"), emptyText: $("emptyText"),
    toast: $("toast"),
  };

  const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const usdCompact = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
  const num = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
  const esc = (v) => String(v ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
  const money = (v) => (typeof v === "number" && Number.isFinite(v) ? (Math.abs(v) >= 10_000 ? usdCompact : usd).format(v) : "–");
  const short = Inputs.shortAddress;
  const day = (t) => (t ? new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(new Date(t * 1000)) : "–");
  function ago(t) {
    if (!t) return "–";
    const s = Math.max(0, Date.now() / 1000 - t);
    return s < 3600 ? `${Math.max(1, Math.floor(s / 60))}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : s < 86400 * 60 ? `${Math.floor(s / 86400)}d ago` : day(t);
  }

  function toast(message) {
    el.toast.textContent = message;
    el.toast.classList.add("show");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.toast.classList.remove("show"), 2600);
  }

  function renderForm(c, raw = {}) {
    el.presetSelect.innerHTML = [`<option value="">Custom wallet</option>`, ...state.presets.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`)].join("");
    el.presetSelect.value = c?.presetId || "";
    el.walletInput.value = c?.wallet ?? raw.wallet ?? "";
    el.checkInput.value = c?.check ?? raw.check ?? 40;
    el.liquidityInput.value = c?.min_liquidity ?? raw.min_liquidity ?? 1000;
    el.titleInput.value = c?.customTitle ? c.title : "";
  }
  const readForm = () => ({ wallet: el.walletInput.value, check: el.checkInput.value, min_liquidity: el.liquidityInput.value, title: el.titleInput.value });
  function showFormError(message) {
    el.formError.hidden = !message;
    el.formError.textContent = message || "";
  }

  async function load({ refresh = false } = {}) {
    const c = state.config;
    if (!c) return;
    const params = Inputs.apiQuery(c);
    const key = params.toString();
    if (!refresh && state.cache.has(key)) {
      state.data = state.cache.get(key);
      state.shownKey = key;
      state.error = null;
      render();
      return;
    }
    state.loading = true;
    state.error = null;
    render();
    try {
      // Refresh numbers reads fresh with a POST; a page load or a link gets the server's saved answer when it has one.
      const response = refresh
        ? await fetch("api/dev", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(Object.fromEntries(params)) })
        : await fetch(`api/dev?${params}`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || `The server answered HTTP ${response.status}.`);
      state.cache.set(key, body);
      state.data = body;
      state.shownKey = key;
    } catch (error) {
      state.data = null;
      state.error = error.message === "Failed to fetch" ? "Could not reach this app's server." : error.message;
    } finally {
      state.loading = false;
      render();
    }
  }

  function renderHead() {
    const c = state.config, s = state.data?.summary;
    el.pageEyebrow.textContent = c?.eyebrow || "Dev wallet";
    el.pageTitle.textContent = c?.title || "Dev wallet";
    el.pageLede.textContent = c?.lede || "Every token a Solana wallet created on pump.fun and other Solana launchpads, and how each one ended.";
    document.title = `${c?.title || "Dev wallet"} · Birdeye Data`;
    // The page says it reads one wallet; when a list was pasted (here or in the app's shared box), which one.
    el.formNote.textContent = c?.note || "One dev wallet at a time: of a pasted list, the first is read. The created-token list comes from pump.fun's public API, which this tab requires.";
    el.lockWallet.innerHTML = c ? `<a href="https://birdeyeterminal.com/solana/wallet-analyzer/${esc(c.wallet)}" target="_blank" rel="noreferrer">${esc(short(c.wallet))}</a>` : "–";
    el.lockActive.textContent = s?.first_created ? `${day(s.first_created)} → ${day(s.last_created)}` : "–";
    const pill = el.pageState;
    pill.classList.remove("ready", "error");
    if (state.loading) pill.textContent = "Loading";
    else if (state.error) { pill.textContent = "Failed"; pill.classList.add("error"); }
    else if (state.data) { pill.textContent = `Live · ${state.data.summary.checked} checked`; pill.classList.add("ready"); }
    else pill.textContent = "No wallet";
    el.loadButton.disabled = state.loading;
    el.refreshButton.disabled = state.loading || !c;
    el.loadButton.textContent = state.loading ? "Loading…" : "Load tokens";
  }

  function renderNotes() {
    const d = state.data;
    const notes = [];
    if (d?.summary.unlisted) notes.push(`pump.fun counts ${num.format(d.summary.total)} tokens created by this wallet but lists only the ${d.summary.listed} largest by market cap; the other ${num.format(d.summary.unlisted)} sit below ${money(d.summary.unlisted_below_usd)} on pump.fun and are not shown.`);
    if (d?.meta.pumpfun_pages_failed) notes.push(`${d.meta.pumpfun_pages_failed} page(s) of pump.fun's list did not load; the list is short by up to ${d.meta.pumpfun_pages_failed * 50} tokens.`);
    if (d?.meta.check_failed) notes.push(`Birdeye did not answer for ${d.meta.check_failed} of the checked tokens; they show as not checked.`);
    if (d?.meta.creator_mismatch) notes.push(`${d.meta.creator_mismatch} row(s) from pump.fun named another creator and were dropped.`);
    el.coverageNote.hidden = !notes.length;
    el.coverageNote.textContent = notes.join(" ");
  }

  function metric(label, value, note) {
    return `<article class="metric"><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(note)}</small></article>`;
  }
  function renderMetrics() {
    const s = state.data?.summary;
    if (state.loading) { el.metricGrid.innerHTML = `<div class="metric-skeleton"></div>`.repeat(4); return; }
    if (!s) {
      el.metricGrid.innerHTML = `<div class="empty-state wide"><strong>${esc(state.error ? "Could not load this wallet." : "No wallet yet.")}</strong><span>${esc(state.error || "Enter a Solana dev wallet above.")}</span></div>`;
      return;
    }
    el.metricGrid.innerHTML = [
      metric("Tokens created", num.format(s.total), s.per_day ? `${s.listed} listed · about ${num.format(s.per_day)} a day over ${s.span_days} days` : `${s.listed} listed`),
      metric("Graduated", num.format(s.graduated), s.graduated_pct !== null ? `${num.format(s.graduated_pct)}% of listed launchpad tokens` : "No launchpad tokens listed"),
      metric("Still trading", `${num.format(s.trading)} of ${num.format(s.checked)}`, `checked on Birdeye; liquidity ≥ ${money(s.min_liquidity)}`),
      metric("Largest survivor", s.biggest ? `${s.biggest.symbol || short(s.biggest.mint)}` : "None", s.biggest ? `${money(s.biggest.mcap)} market cap · all survivors ${money(s.survivors_mcap)}` : "No checked token still trades"),
    ].join("");
  }

  function renderChips() {
    const s = state.data?.summary;
    el.tickersPanel.hidden = !s;
    if (!s) return;
    el.tickerChips.innerHTML = s.tickers.length ? s.tickers.map((t) => `<span class="chip"><b>${esc(t.symbol)}</b> ×${t.count}</span>`).join("") : `<span class="muted">No ticker used twice.</span>`;
    el.launchpadChips.innerHTML = Object.entries(s.launchpads).map(([name, n]) => `<span class="chip quiet">${esc(name)} ${n}</span>`).join("");
  }

  const OUTCOME = { trading: ["Still trading", "ready"], faded: ["Faded", "error"], unchecked: ["Not checked", ""] };
  const LAUNCH = { graduated: "Graduated", curve: "Not graduated", none: "No launchpad" };
  function renderTable() {
    const d = state.data;
    const q = state.query.trim().toLowerCase();
    const rows = (d?.tokens || []).filter((r) => {
      if (state.filter === "trading" || state.filter === "faded") { if (r.outcome !== state.filter) return false; }
      else if (state.filter !== "all" && r.launch !== state.filter) return false;
      return !q || [r.symbol, r.name, r.mint].some((v) => v && String(v).toLowerCase().includes(q));
    });
    el.tokensLine.textContent = d ? `${rows.length} of ${d.tokens.length} listed tokens. Still trading first (by Birdeye market cap), then the rest by pump.fun market cap.` : "Still trading first (by Birdeye market cap), then the rest by pump.fun market cap.";
    el.tableEmpty.hidden = !d || rows.length > 0;
    el.emptyTitle.textContent = d?.tokens.length ? "No token matches." : "This wallet has no created tokens on pump.fun.";
    el.emptyText.textContent = d?.tokens.length ? "Clear the search or pick All listed." : "pump.fun lists nothing for it. The tab covers Solana creators on pump.fun's list only.";
    el.tableBody.innerHTML = rows.map((r) => {
      const [label, tone] = OUTCOME[r.outcome];
      return `<tr>
        <td><a class="token-id" href="https://birdeyeterminal.com/solana/token/${esc(r.mint)}" target="_blank" rel="noreferrer">${r.logo ? `<img class="logo" src="${esc(r.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}<span class="token-text"><b>${esc(r.symbol || short(r.mint))}</b><small>${esc(r.name || "")} · ${esc(short(r.mint))}</small></span></a></td>
        <td>${esc(r.launchpad || "–")}</td>
        <td class="cell-time">${esc(day(r.created))}</td>
        <td>${esc(LAUNCH[r.launch])}</td>
        <td class="numeric money">${esc(money(r.liquidity))}</td>
        <td class="numeric money">${esc(money(r.mcap))}</td>
        <td class="numeric money muted-money">${esc(money(r.pump_mcap_usd))}</td>
        <td class="numeric cell-time">${esc(ago(r.last_trade))}</td>
        <td><span class="status-label ${tone}">${esc(label)}</span></td></tr>`;
    }).join("");
  }

  function render() {
    renderHead();
    renderNotes();
    renderMetrics();
    renderChips();
    renderTable();
  }

  el.form.addEventListener("submit", (event) => {
    event.preventDefault();
    const { config: typed, error } = Inputs.build(readForm());
    showFormError(error);
    if (!typed) return;
    const config = Inputs.ownTitle(typed, state.presets);
    const preset = state.presets.find((p) => p.id === el.presetSelect.value);
    const same = preset && JSON.stringify(Inputs.build(preset.inputs).config) === JSON.stringify(config);
    state.config = same ? { ...config, presetId: preset.id, eyebrow: preset.display?.eyebrow || "", lede: preset.display?.lede || "" } : { ...config, presetId: null, eyebrow: "", lede: "" };
    el.titleInput.value = config.customTitle ? config.title : "";
    if (!same) el.presetSelect.value = "";
    history.replaceState(null, "", same ? `?preset=${preset.id}` : Inputs.toSearch(state.config));
    if (Inputs.apiQuery(state.config).toString() === state.shownKey && state.data) { toast("This wallet is already on screen. Use Refresh numbers for fresh reads."); render(); return; }
    load();
  });
  el.refreshButton.addEventListener("click", () => load({ refresh: true }));
  el.presetSelect.addEventListener("change", () => {
    const preset = state.presets.find((p) => p.id === el.presetSelect.value);
    if (!preset) return;
    const { config, error } = Inputs.fromPreset(preset);
    showFormError(error);
    if (!config) return;
    state.config = config;
    renderForm(config);
    history.replaceState(null, "", `?preset=${preset.id}`);
    load();
  });
  el.searchInput.addEventListener("input", () => { state.query = el.searchInput.value; renderTable(); });
  el.filterSelect.addEventListener("change", () => { state.filter = el.filterSelect.value; renderTable(); });

  (async () => {
    try {
      const { config, error, raw, presets } = await Inputs.resolve();
      state.presets = presets;
      state.config = config;
      renderForm(config, raw);
      showFormError(error);
      render();
      if (config) load();
    } catch {
      state.error = "Could not read the presets.";
      render();
    }
  })();
})();
