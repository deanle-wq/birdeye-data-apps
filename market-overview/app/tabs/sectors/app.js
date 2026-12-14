"use strict";
// Sector Board: price, 24h volume and protocol revenue for a list of tokens, live from /api/sectors.
// Engine: the solana-privacy-analytics prototype (KPI row, leaderboard table), with its typed-in figures replaced by
// Birdeye data and its protocol list replaced by the token-list input.
// A board loads with a GET (served from a 60 s cache). Reload is a POST (a live read). A board over 20 tokens is a
// large job: a link alone does not read it; the Open button or Load starts it (POST, a few an hour per visitor).
// The auto refresh skips large boards and stops while the browser tab is hidden.
const AUTO_REFRESH_MS = 120_000;
const WIDE_TOKENS = 20;
const START_FLAG = "sector-board:start"; // set by the Open button, so the page it opens starts a large board
const CHAIN_NAMES = { solana: "Solana", ethereum: "Ethereum", bsc: "BNB Chain", base: "Base", arbitrum: "Arbitrum", optimism: "Optimism", polygon: "Polygon", avalanche: "Avalanche", zksync: "zkSync", monad: "Monad", robinhood: "Robinhood Chain" };

const state = { config: null, data: null, loading: false, loadedAt: 0 };
const session = {
  get(key) { try { return sessionStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { sessionStorage.setItem(key, value); } catch { /* storage blocked: the Load button still works */ } },
  remove(key) { try { sessionStorage.removeItem(key); } catch { /* ignore */ } },
};
const isWide = (c) => !c.top && c.tokens.length > WIDE_TOKENS;

const $ = (s) => document.querySelector(s);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const esc = (v = "") => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (v, d = 1) => {
  if (v === null || v === undefined) return "—";
  const n = num(v), a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(d)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(d)}M`;
  if (a >= 1e3) return `$${(n / 1e3).toFixed(d)}K`;
  return `$${n.toFixed(a < 10 && a > 0 ? 2 : 0)}`;
};
const fmtPrice = (p) => {
  if (p === null || p === undefined) return "—";
  const n = num(p);
  if (n >= 1) return `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (n >= 0.01) return `$${n.toFixed(4)}`;
  if (n > 0) return `$${n.toPrecision(3)}`;
  return "$0";
};
const pct = (v) => (v === null || v === undefined ? "—" : `${v > 0 ? "+" : ""}${num(v).toFixed(1)}%`);
const integer = (v) => (v === null || v === undefined ? "—" : Math.round(num(v)).toLocaleString("en-US"));
const shortAddr = (a = "") => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);
const chainName = (c) => CHAIN_NAMES[c] || c;

function statCard(label, value, detail = "") {
  return `<div class="stat"><span>${esc(label)}</span><strong>${value}</strong>${detail ? `<small>${esc(detail)}</small>` : ""}</div>`;
}
function setStatus(text, mode = "ready") { $("#statusText").textContent = text; $("#statusDot").className = `dot ${mode}`; }
function showError(message = "") { $("#errorBox").textContent = message; $("#errorBox").className = `banner${message ? " show" : ""}`; }
function showStart(message = "") { $("#startText").textContent = message; $("#startBox").className = `banner info start-box${message ? " show" : ""}`; }
function showLimits(l) {
  if (l) $("#limitsNote").textContent = `up to ${l.max_tokens} tokens or a top ${l.max_top} per board, ${l.max_protocols} revenue slugs; a board over ${l.wide_tokens} tokens reads from the Load button, ${l.live_reads_per_hour} an hour per visitor.`;
}

function renderHead() {
  const c = state.config, d = state.data;
  const title = c.display.title || (c.top ? `Top ${c.top} by 24h volume · ${chainName(c.chain)}` : `${c.tokens.length} tokens · ${chainName(c.chain)}`);
  document.title = `${title} · Sector Board`;
  $("#pageTitle").textContent = title;
  $("#boardTitle").textContent = title;
  $("#caseNote").textContent = c.display.note || "";
  $("#modeChip").textContent = c.top ? `Top ${c.top} by 24h volume` : `${c.tokens.length} tokens from the input`;
  $("#footerChain").textContent = `x-chain: ${c.chain}`;
  if (!d) return;
  const t = d.totals;
  $("#boardStats").innerHTML = [
    statCard("Vol 24h", money(t.volume_24h), `${t.counted} of ${t.tokens} tokens counted`),
    statCard("Market cap", money(t.market_cap), "sum of counted tokens"),
    statCard("Liquidity", money(t.liquidity), t.flagged ? `${t.flagged} flagged, not counted` : "no rows flagged"),
    statCard("Revenue 24h", t.revenue_24h === null ? "—" : money(t.revenue_24h), t.revenue_30d === null ? "no revenue slugs" : `${money(t.revenue_30d)} over 30d`),
  ].join("");
}

function renderBars() {
  const rows = state.data.rows.filter((r) => !r.flags.length);
  const total = rows.reduce((s, r) => s + num(r.volume_24h), 0);
  const top = rows.slice(0, 8);
  const rest = rows.slice(8);
  const items = top.map((r) => ({ name: r.symbol || shortAddr(r.address), v: num(r.volume_24h) }));
  if (rest.length) items.push({ name: `+${rest.length} more`, v: rest.reduce((s, r) => s + num(r.volume_24h), 0) });
  const max = Math.max(...items.map((i) => i.v), 1);
  $("#volumeBars").innerHTML = items.length && total
    ? items.map((i) => `<div class="counter-row"><span class="cname" title="${esc(i.name)}">${esc(i.name)}</span><div class="counter-bar"><span style="width:${Math.max(2, (i.v / max) * 100).toFixed(1)}%"></span></div><span class="counter-val"><b>${money(i.v)}</b> · ${((i.v / total) * 100).toFixed(1)}%</span></div>`).join("")
    : `<p class="muted">No counted volume on this board.</p>`;
}

function renderRevenue() {
  const rev = state.data.revenue;
  $("#revenueCard").hidden = !rev;
  document.body.classList.toggle("no-revenue", !rev);
  if (!rev) return;
  const ok = rev.protocols.filter((p) => !p.error).sort((a, b) => b.total30d - a.total30d);
  const max = Math.max(...ok.map((p) => p.total30d), 1);
  const lines = ok.map((p) => {
    const onBoard = state.data.rows.some((r) => r.revenue?.protocols.includes(p.name));
    return `<div class="counter-row"><span class="cname" title="${esc(p.name)}"><a href="${esc(p.url)}" target="_blank" rel="noreferrer">${esc(p.name)}</a></span><div class="counter-bar"><span style="width:${Math.max(2, (p.total30d / max) * 100).toFixed(1)}%"></span></div><span class="counter-val"><b>${money(p.total24h)}</b> 24h · ${money(p.total30d)} 30d${onBoard ? "" : " · no token on board"}</span></div>`;
  });
  const misses = rev.protocols.filter((p) => p.error).map((p) => `<li><code>${esc(p.slug)}</code>: ${esc(p.error)}</li>`);
  $("#revenueList").innerHTML = (lines.join("") || `<p class="muted">No revenue returned.</p>`) + (misses.length ? `<ul class="misses">${misses.join("")}</ul>` : "");
}

function renderTable() {
  const { rows, missing, chain } = state.data;
  $("#tableSub").textContent = `${rows.length} tokens, highest 24h volume first`;
  $("#boardTable tbody").innerHTML = rows.map((r, i) => {
    const flag = r.flags.includes("churn") ? `<span class="pill warn" title="24h volume above 200x liquidity">churn</span>` : r.flags.includes("no-pool") ? `<span class="pill warn" title="Volume with no liquidity behind it">no pool</span>` : "";
    const link = `https://birdeye.so/token/${encodeURIComponent(r.address)}?chain=${encodeURIComponent(chain)}`;
    const logo = r.logo ? `<img src="${esc(r.logo)}" alt="" loading="lazy" onerror="this.remove()">` : "";
    return `<tr class="${r.flags.length ? "flagged" : ""}">
      <td class="right rank-cell">${i + 1}</td>
      <td><a class="tok" href="${link}" target="_blank" rel="noreferrer">${logo}<b>${esc(r.symbol || "?")}</b></a> ${flag}<code class="pool-id" title="${esc(r.address)}">${esc(shortAddr(r.address))}${r.name ? ` · ${esc(r.name)}` : ""}</code></td>
      <td class="right">${fmtPrice(r.price)}</td>
      <td class="right ${num(r.price_change_24h) >= 0 ? "pos" : "neg"}">${pct(r.price_change_24h)}</td>
      <td class="right"><b>${money(r.volume_24h)}</b></td>
      <td class="right">${money(r.liquidity)}</td>
      <td class="right">${r.v_to_l === null ? "—" : r.v_to_l > 1e6 ? ">1M x" : `${r.v_to_l.toFixed(1)}x`}</td>
      <td class="right">${money(r.market_cap)}</td>
      <td class="right">${integer(r.trades_24h)}</td>
      <td class="right rev-col" title="${esc(r.revenue?.protocols.join(", ") || "")}">${r.revenue ? money(r.revenue.total24h) : "—"}</td>
      <td class="right rev-col">${r.revenue ? money(r.revenue.total30d) : "—"}</td>
    </tr>`;
  }).join("");
  $("#missingNote").textContent = missing.length ? `Birdeye had no market data for ${missing.length} address${missing.length > 1 ? "es" : ""}: ${missing.map(shortAddr).join(", ")}.` : "";
}

async function load({ auto = false, start = false } = {}) {
  if (state.loading) return;
  state.loading = true;
  $("#reloadBtn").disabled = true;
  $("#startBtn").disabled = true;
  if (!auto) setStatus("Loading board", "loading");
  try {
    const c = state.config;
    const q = new URLSearchParams({ chain: c.chain });
    if (c.tokens.length) q.set("tokens", c.tokens.join(","));
    else q.set("top", String(c.top));
    if (c.protocols.length) q.set("protocols", c.protocols.join(","));
    const response = await fetch(`api/sectors?${q}`, { method: start ? "POST" : "GET", cache: "no-store" });
    const body = await response.json().catch(() => ({}));
    showLimits(body.limits);
    if (response.status === 409 && body.start_required) {
      showError();
      showStart(body.error);
      if (!state.data) { $("#main").hidden = true; setStatus("Waiting for Load", "warning"); }
      return;
    }
    if (!response.ok) throw new Error(body.error || `The board API answered ${response.status}.`);
    state.data = body;
    state.loadedAt = Date.now();
    showError();
    showStart();
    $("#main").hidden = false;
    renderHead(); renderBars(); renderRevenue(); renderTable();
    $("#lastUpdated").textContent = `Live · ${new Date(body.captured_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}`;
    setStatus(`Live · ${body.rows.length} tokens`, "live");
  } catch (error) {
    if (state.data) { showError(`Refresh failed: ${error.message} The last loaded board stays on screen.`); setStatus("Showing last data", "warning"); }
    else { $("#main").hidden = true; showError(error.message); setStatus("No data", "warning"); }
  } finally {
    state.loading = false;
    $("#reloadBtn").disabled = false;
    $("#startBtn").disabled = false;
  }
}

function bindForm(presets, raw) {
  const select = $("#presetSelect");
  select.innerHTML = presets.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join("") + '<option value="">Any tokens…</option>';
  select.value = state.config?.presetId || "";
  const chainSelect = $("#chainSelect");
  chainSelect.innerHTML = Inputs.CHAINS.map((c) => `<option value="${c}">${esc(chainName(c))}</option>`).join("");
  const src = state.config || raw || {};
  chainSelect.value = Inputs.CHAINS.includes(src.chain) ? src.chain : Inputs.DEFAULT_CHAIN;
  $("#tokensInput").value = Array.isArray(src.tokens) ? src.tokens.join(", ") : src.tokens || "";
  $("#topInput").value = src.top || "";
  $("#protocolsInput").value = Array.isArray(src.protocols) ? src.protocols.join(", ") : src.protocols || "";
  // a preset's revenue slugs belong to its own tokens: editing the token list clears them unless the visitor typed their own
  const presetSlugs = $("#protocolsInput").value;
  const clearPresetSlugs = () => { if (state.config?.presetId && $("#protocolsInput").value === presetSlugs) $("#protocolsInput").value = ""; };
  $("#tokensInput").addEventListener("input", clearPresetSlugs);
  $("#topInput").addEventListener("input", clearPresetSlugs);
  select.addEventListener("change", () => { if (select.value) location.search = `?preset=${encodeURIComponent(select.value)}`; else $("#tokensInput").focus(); });
  $("#boardForm").addEventListener("submit", (event) => {
    event.preventDefault();
    try {
      const v = Inputs.validate({ chain: chainSelect.value, tokens: $("#tokensInput").value, top: $("#topInput").value, protocols: $("#protocolsInput").value });
      $("#formError").textContent = "";
      const q = new URLSearchParams({ chain: v.chain });
      if (v.tokens.length) q.set("tokens", v.tokens.join(","));
      else q.set("top", String(v.top));
      if (v.protocols.length) q.set("protocols", v.protocols.join(","));
      // an explicit Open starts a large board on the page it opens; a shared link alone does not
      session.set(START_FLAG, `?${q}`);
      location.search = `?${q}`;
    } catch (problem) {
      $("#formError").textContent = problem.message;
    }
  });
  $("#reloadBtn").addEventListener("click", () => state.config && load({ start: true }));
  $("#startBtn").addEventListener("click", () => state.config && load({ start: true }));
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
  if (resolved.error) {
    $("#main").hidden = true;
    setStatus("Invalid input", "warning");
    showError(resolved.error);
    return;
  }
  renderHead();
  const startFlag = session.get(START_FLAG);
  session.remove(START_FLAG);
  await load();
  if ($("#startBox").classList.contains("show") && startFlag === location.search) await load({ start: true });
  // auto refresh: small boards only, and only while the tab is visible (catches up when it is shown again)
  const due = () => !document.hidden && !isWide(state.config) && state.data && Date.now() - state.loadedAt >= AUTO_REFRESH_MS;
  setInterval(() => { if (due()) load({ auto: true }); }, 15_000);
  document.addEventListener("visibilitychange", () => { if (due()) load({ auto: true }); });
})();
