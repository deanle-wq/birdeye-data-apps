"use strict";
// Launchpad Board: one launchpad's tokens, live from /api/board, set by a launchpad config.
// Sections and formatters come from the source terminal (sector pulse, leaderboard, heating up,
// new launch radar); the config and page copy come from inputs.js and the preset.
const AUTO_REFRESH_MS = 120_000;
const CHAIN_NAMES = { base: "Base", solana: "Solana", ethereum: "Ethereum", bsc: "BNB Chain", arbitrum: "Arbitrum", optimism: "Optimism", polygon: "Polygon", avalanche: "Avalanche", zksync: "zkSync", monad: "Monad", robinhood: "Robinhood Chain" };

const state = { config: null, data: null, loading: false, sort: { field: "volume_24h", dir: "desc" }, type: "all", search: "", tf: "1h" };

/* ── helpers (source formatters) ── */
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const has = (v) => v !== null && v !== undefined && Number.isFinite(Number(v));
const money = (v, d = 1) => {
  if (!has(v)) return "—";
  const n = num(v), a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(d)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(d)}M`;
  if (a >= 1e3) return `$${(n / 1e3).toFixed(d)}K`;
  return `$${n.toFixed(a < 10 && a > 0 ? 2 : 0)}`;
};
const integer = (v) => (has(v) ? Math.round(num(v)).toLocaleString("en-US") : "—");
const compact = (v) => {
  if (!has(v)) return "—";
  const n = num(v), a = Math.abs(n);
  if (a >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return integer(n);
};
const fmtPrice = (p) => {
  const n = num(p);
  if (!n) return "—";
  if (n >= 1) return `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (n >= 0.01) return `$${n.toFixed(4)}`;
  if (n >= 0.0001) return `$${n.toFixed(6)}`;
  return `$${n.toPrecision(3)}`;
};
const pct = (v) => (has(v) ? `${num(v) > 0 ? "+" : ""}${num(v).toFixed(1)}%` : "—");
const signClass = (v) => (!has(v) ? "muted" : num(v) >= 0 ? "positive" : "negative");
const shortAddr = (a = "") => (a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);
const esc = (v = "") => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ago = (u) => {
  const s = Math.floor(Date.now() / 1000) - num(u);
  if (!u || s < 0) return "—";
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
};
const chainName = (c) => CHAIN_NAMES[c] || c;
const birdeyeToken = (a) => `https://birdeye.so/token/${encodeURIComponent(a)}?chain=${encodeURIComponent(state.config.inputs.chain)}`;
const liqRatio = (t) => (num(t.market_cap) > 0 ? num(t.liquidity) / num(t.market_cap) : 0);
const healthClass = (r) => (r >= 0.15 ? "good" : r >= 0.05 ? "mid" : "low");
const buyShare = (t) => {
  const b = num(t.buy_24h), s = num(t.sell_24h);
  if (b + s) return b / (b + s);
  const bv = num(t.volume_buy_24h), sv = num(t.volume_sell_24h);
  return bv + sv ? bv / (bv + sv) : null;
};
const launched = (t) => t.launched_at || t.recent_listing_time || null;

function logoCell(t) {
  const short = (t.symbol || "?").slice(0, 3);
  if (!t.logo_uri || !/^https:\/\//.test(t.logo_uri)) return `<span class="token-logo ph">${esc(short)}</span>`;
  return `<img class="token-logo" src="${esc(t.logo_uri)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-s="${esc(short)}" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'token-logo ph',textContent:this.dataset.s}))">`;
}
function statCard(label, value, detail = "", cls = "") {
  return `<div class="stat"><span>${esc(label)}</span><strong class="${cls}">${value}</strong>${detail ? `<small>${esc(detail)}</small>` : ""}</div>`;
}
function setStatus(text, mode = "ready") {
  $("#statusText").textContent = text;
  $("#statusDot").className = `dot ${mode}`;
}
function showError(message = "", kind = "") {
  const box = $("#errorBox");
  box.textContent = message;
  box.className = `banner${message ? " show" : ""}${kind ? ` ${kind}` : ""}`;
}

/* ── head + sector pulse ── */
function renderHead() {
  const { inputs, display } = state.config;
  const unit = display.unit || "tokens";
  const name = display.name || `Custom ${inputs.list.replace("_", " ")} on ${chainName(inputs.chain)}`;
  document.title = `${name} · Launchpad Board`;
  $("#pageLabel").textContent = `· ${chainName(inputs.chain)}`;
  $("#boardTitle").textContent = name;
  $("#caseNote").textContent = display.note || "";
  $("#footerSource").textContent = state.data?.source || `x-chain: ${inputs.chain}`;
  if (!state.data) return;
  const s = state.data.sector, d = state.data.discovery;
  $("#discoveryChip").textContent = `${d.method} · ${integer(d.birdeye_calls)} Birdeye calls`;
  $("#pulseStats").innerHTML = [
    statCard(unit, integer(s.token_count), "with Birdeye market data"),
    statCard("24h volume", money(s.total_volume_24h), "DEX, summed"),
    statCard("Liquidity", money(s.total_liquidity), "pooled"),
    statCard("Market cap", money(s.total_market_cap), "summed"),
    statCard("24h trades", compact(s.total_trades_24h), "swaps"),
    statCard("24h traders", compact(s.total_unique_wallets_24h), "summed per token"),
    statCard("Buy vol · 24h", money(s.buy_volume_24h), "", "pos"),
    statCard("Sell vol · 24h", money(s.sell_volume_24h), "", "neg"),
  ].join("");
}

/* ── leaderboard ── */
function sortValue(t, field) {
  if (field === "symbol") return (t.symbol || "").toLowerCase();
  if (field === "liq_ratio") return liqRatio(t);
  if (field === "buy_share") return buyShare(t) ?? -1;
  return has(t[field]) ? num(t[field]) : -Infinity;
}
function rows() {
  const q = state.search.trim().toLowerCase();
  let list = (state.data.tokens || []).filter((t) => state.type === "all" || (t.type || "—") === state.type);
  if (q) list = list.filter((t) => `${t.symbol} ${t.name} ${t.address}`.toLowerCase().includes(q));
  const { field, dir } = state.sort;
  return [...list].sort((a, b) => {
    const av = sortValue(a, field), bv = sortValue(b, field);
    return av < bv ? (dir === "asc" ? -1 : 1) : av > bv ? (dir === "asc" ? 1 : -1) : 0;
  });
}
function pressureCell(t) {
  const share = buyShare(t);
  if (share === null) return `<span class="muted">—</span>`;
  const p = Math.round(share * 100);
  return `<div class="pressure"><div class="pressure-bar"><span class="pressure-buy" style="width:${p}%"></span></div><span class="pressure-label"><b>${p}%</b> buy</span></div>`;
}
function renderTypeFilter() {
  const types = Object.entries(state.data.sector.types || {});
  if (types.length < 2 && state.type === "all") { $("#typeFilter").innerHTML = ""; return; }
  $("#typeFilter").innerHTML = [["all", { count: state.data.tokens.length }], ...types]
    .map(([k, v]) => `<button type="button" data-type="${esc(k)}" aria-pressed="${state.type === k}">${esc(k === "all" ? "All" : k)} <small>${integer(v.count)}</small></button>`).join("");
}
function renderLeaderboard() {
  const list = rows();
  $("#leaderTable tbody").innerHTML = list.length ? list.map((t, i) => {
    const r = liqRatio(t);
    const badge = t.type ? `<span class="type-badge">${esc(t.type)}</span>` : "";
    return `<tr>
      <td class="right rank-cell">${i + 1}</td>
      <td><div class="token-cell">${logoCell(t)}<div class="token-id"><a class="ticker-link" href="${birdeyeToken(t.address)}" target="_blank" rel="noreferrer">${esc(t.symbol || shortAddr(t.address))}</a> ${badge}<small title="${esc(t.address)}">${esc((t.name || "").slice(0, 32))} · ${esc(shortAddr(t.address))}</small></div></div></td>
      <td class="right">${fmtPrice(t.price)}</td>
      <td class="right ${signClass(t.price_change_1h)}">${pct(t.price_change_1h)}</td>
      <td class="right ${signClass(t.price_change_24h)}">${pct(t.price_change_24h)}</td>
      <td class="right"><b>${money(t.volume_24h)}</b></td>
      <td class="right">${money(t.liquidity)}</td>
      <td class="right">${num(t.market_cap) > 0 ? `<span class="health-chip ${healthClass(r)}">${(r * 100).toFixed(r >= 0.1 ? 0 : 1)}%</span>` : "—"}</td>
      <td class="right">${money(t.market_cap)}</td>
      <td class="right">${integer(t.trades_24h)}</td>
      <td class="right">${integer(t.unique_wallets_24h)}</td>
      <td>${pressureCell(t)}</td>
    </tr>`;
  }).join("") : `<tr><td colspan="12" class="empty-row">No token matches this filter.</td></tr>`;
  $("#leaderSub").textContent = `${list.length} of ${state.data.tokens.length} shown · sorted by ${state.sort.field.replace(/_/g, " ")}`;
  $$("#leaderTable th[data-sort]").forEach((th) => {
    th.classList.toggle("sort-active", th.dataset.sort === state.sort.field);
    th.classList.toggle("asc", th.dataset.sort === state.sort.field && state.sort.dir === "asc");
  });
}

/* ── heating up + newest ── */
function renderHeating() {
  const vf = `volume_${state.tf}`, cf = `price_change_${state.tf}`;
  const list = [...state.data.tokens].filter((t) => has(t[vf])).sort((a, b) => num(b[vf]) - num(a[vf])).slice(0, 8);
  $("#heatingList").innerHTML = list.length ? list.map((t, i) => `
    <a class="heat-item" href="${birdeyeToken(t.address)}" target="_blank" rel="noreferrer">
      <span class="heat-rank">${i + 1}</span>
      <div class="heat-id"><b>${esc(t.symbol || shortAddr(t.address))}</b><small>${esc((t.name || "").slice(0, 26))}</small></div>
      <div class="heat-vol">${money(t[vf])}<small>${state.tf} vol</small></div>
      <div class="heat-chg ${signClass(t[cf])}">${pct(t[cf])}</div>
    </a>`).join("") : `<p class="muted">No ${state.tf} volume in this list.</p>`;
}
function renderRadar() {
  const dated = [...state.data.tokens].filter(launched).sort((a, b) => num(launched(b)) - num(launched(a))).slice(0, 6);
  $("#radarSub").textContent = dated.length ? "Most recent launches (or first Birdeye listing) in the list" : "No launch times in this list; showing the top by volume";
  const list = dated.length ? dated : state.data.tokens.slice(0, 6);
  $("#radarGrid").innerHTML = list.map((t) => `
    <a class="runner-item" href="${birdeyeToken(t.address)}" target="_blank" rel="noreferrer">
      <div><span class="runner-when">${launched(t) ? `New · ${ago(launched(t))} ago` : "Top volume"}</span><strong>${esc(t.symbol || shortAddr(t.address))}</strong><small>${esc((t.name || "").slice(0, 30))}</small></div>
      <div class="runner-metrics"><span>Mkt cap<b>${money(t.market_cap)}</b></span><span>24h vol<b>${money(t.volume_24h)}</b></span><span>Liquidity<b>${money(t.liquidity)}</b></span></div>
    </a>`).join("");
}

function renderAll() {
  $("#main").hidden = false;
  renderHead();
  renderTypeFilter();
  renderLeaderboard();
  renderHeating();
  renderRadar();
  const ts = new Date(state.data.captured_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
  $("#lastUpdated").textContent = `Live · ${ts}`;
}

/* ── data ── */
// A preset loads with a GET and refreshes on its own. A config of your own is built only by a POST
// from the Open or Reload button (a link never starts a scan), within the server's caps.
const limitsText = (l) => `Presets load on their own and refresh every 2 minutes while this tab is visible. A config of your own is built only when you press Open or Reload: at most ${l.pages} list pages, ${l.maxTokens} tokens, ${l.addresses} addresses and ${l.maxCalls} Birdeye calls per build, ${l.buildsPerHour} builds an hour per visitor.`;
function showLimits(limits) {
  if (limits) $("#capHint").textContent = limitsText(limits);
}

async function load({ auto = false, start = false } = {}) {
  if (state.loading) return;
  state.loading = true;
  $("#reloadBtn").disabled = true;
  if (!auto) setStatus("Building the board", "loading");
  try {
    const response = start
      ? await fetch("api/board", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(state.config.inputs), cache: "no-store" })
      : await fetch(`api/board?${new URLSearchParams(state.config.inputs)}`, { cache: "no-store" });
    const body = await response.json().catch(() => ({}));
    showLimits(body.limits);
    if (response.status === 409 && body.status === "not_started") {
      $("#main").hidden = !state.data;
      showError(`${body.error} Check the config above, then press Open.`, "info");
      setStatus("Not built", "warning");
      return;
    }
    if (!response.ok) throw new Error(body.error || `The board API answered ${response.status}.`);
    state.data = body;
    if (!auto) showError();
    renderAll();
    setStatus(`Live · ${body.tokens.length} tokens`, "live");
  } catch (error) {
    if (state.data) {
      showError(`Refresh failed: ${error.message} The last board stays on screen.`);
      setStatus("Showing last data", "warning");
    } else {
      $("#main").hidden = true;
      showError(error.message);
      setStatus("No data", "warning");
    }
  } finally {
    state.loading = false;
    $("#reloadBtn").disabled = false;
  }
}

/* ── controls ── */
function syncSourceField() {
  const spec = Inputs.LISTS[$("#listSelect").value];
  $("#sourceLabel").textContent = { prefixes: "Prefixes", platform_ids: "Platform ids", provider: "Public list", addresses: "Addresses" }[spec.field];
  $("#sourceHint").textContent = spec.hint;
  $("#sourceInput").placeholder = spec.hint;
}
function bindForm(presets, raw) {
  const cfg = state.config?.inputs || raw || {};
  $("#presetSelect").innerHTML = presets.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join("") + '<option value="">Custom config…</option>';
  $("#presetSelect").value = state.config?.presetId || "";
  $("#listSelect").innerHTML = Object.entries(Inputs.LISTS).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join("");
  $("#listSelect").value = Inputs.LISTS[cfg.list] ? cfg.list : "token_list";
  $("#chainSelect").innerHTML = Inputs.CHAINS.map((c) => `<option value="${c}">${esc(chainName(c))}</option>`).join("");
  $("#chainSelect").value = Inputs.CHAINS.includes(cfg.chain) ? cfg.chain : "solana";
  const spec = Inputs.LISTS[$("#listSelect").value];
  $("#sourceInput").value = cfg[spec.field] || "";
  $("#maxInput").value = cfg.max_tokens || "";
  $("#rulesInput").value = cfg.type_rules || "";
  syncSourceField();
  $("#presetSelect").addEventListener("change", (e) => {
    if (e.target.value) location.search = `?preset=${encodeURIComponent(e.target.value)}`;
    else $("#sourceInput").focus();
  });
  $("#listSelect").addEventListener("change", () => { $("#sourceInput").value = ""; syncSourceField(); });
  $("#configForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const field = Inputs.LISTS[$("#listSelect").value].field;
    const keep = state.config?.inputs || {};
    try {
      const next = Inputs.validate({
        list: $("#listSelect").value,
        chain: $("#chainSelect").value,
        [field]: $("#sourceInput").value,
        max_tokens: $("#maxInput").value,
        type_rules: $("#rulesInput").value,
        pages: keep.pages,
        vol_floor: keep.vol_floor,
        default_type: keep.default_type,
      });
      $("#formError").textContent = "";
      // the address names the config; the scan itself starts here, with a POST
      history.replaceState(null, "", `${location.pathname}?${new URLSearchParams(next)}`);
      state.config = { inputs: next, display: {}, presetId: null };
      state.data = null;
      $("#presetSelect").value = "";
      renderHead();
      load({ start: true });
    } catch (problem) {
      $("#formError").textContent = problem.message;
    }
  });
  $("#reloadBtn").addEventListener("click", () => state.config && load({ start: !state.config.presetId }));
  $("#searchInput").addEventListener("input", (e) => { state.search = e.target.value; if (state.data) renderLeaderboard(); });
  $("#leaderTable thead").addEventListener("click", (e) => {
    const th = e.target.closest("th[data-sort]");
    if (!th || !state.data) return;
    state.sort = { field: th.dataset.sort, dir: state.sort.field === th.dataset.sort && state.sort.dir === "desc" ? "asc" : "desc" };
    renderLeaderboard();
  });
  $("#typeFilter").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-type]");
    if (!b) return;
    state.type = b.dataset.type;
    renderTypeFilter();
    renderLeaderboard();
  });
  $("#heatTf").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-tf]");
    if (!b || !state.data) return;
    state.tf = b.dataset.tf;
    $$("#heatTf button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    renderHeating();
  });
}

(async () => {
  let resolved;
  try {
    resolved = await Inputs.resolve();
  } catch (error) {
    showError(`Could not load the presets: ${error.message}`);
    setStatus("No data", "warning");
    return;
  }
  state.config = resolved.config;
  bindForm(resolved.presets, resolved.raw);
  showLimits({ pages: 10, maxTokens: 300, addresses: 100, maxCalls: 60, buildsPerHour: 6 }); // the server's answer replaces these
  if (resolved.error) {
    $("#main").hidden = true;
    setStatus("Invalid input", "warning");
    showError(resolved.error);
    return;
  }
  renderHead();
  await load();
  if (resolved.note && state.data) showError(resolved.note, "info");
  // presets only: a config of your own refreshes when Reload is pressed
  setInterval(() => { if (document.visibilityState === "visible" && state.config?.presetId) load({ auto: true }); }, AUTO_REFRESH_MS);
})();
