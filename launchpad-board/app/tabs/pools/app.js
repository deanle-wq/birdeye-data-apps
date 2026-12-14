"use strict";
// Pool Monitor: one token's pools (liquidity, 24h volume, price per pool), live from /api/pools.
// Split from the source terminal's pool monitor and token drawer; inputs come from inputs.js.
const AUTO_REFRESH_MS = 60_000;

const EXPLORERS = {
  base: "https://basescan.org/token/",
  ethereum: "https://etherscan.io/token/",
  bsc: "https://bscscan.com/token/",
  arbitrum: "https://arbiscan.io/token/",
  optimism: "https://optimistic.etherscan.io/token/",
  polygon: "https://polygonscan.com/token/",
  avalanche: "https://snowtrace.io/token/",
  solana: "https://solscan.io/token/",
};
const CHAIN_NAMES = { base: "Base", solana: "Solana", ethereum: "Ethereum", bsc: "BNB Chain", arbitrum: "Arbitrum", optimism: "Optimism", polygon: "Polygon", avalanche: "Avalanche", zksync: "zkSync", monad: "Monad", robinhood: "Robinhood Chain" };

const state = { config: null, data: null, loading: false, chart: null };

/* ── helpers (formatters from the source terminal) ── */
const $ = (s) => document.querySelector(s);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const money = (v, d = 1) => {
  const n = num(v), a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(d)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(d)}M`;
  if (a >= 1e3) return `$${(n / 1e3).toFixed(d)}K`;
  return `$${n.toFixed(a < 10 && a > 0 ? 2 : 0)}`;
};
const integer = (v) => Math.round(num(v)).toLocaleString("en-US");
const fmtPrice = (p) => {
  const n = num(p);
  if (!n) return "—";
  if (n >= 1) return `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (n >= 0.01) return `$${n.toFixed(4)}`;
  if (n >= 0.0001) return `$${n.toFixed(6)}`;
  return `$${n.toPrecision(3)}`;
};
// pool price: a ratio between two tokens, any size, about five significant digits
const fmtRatio = (v) => {
  if (v == null || !Number.isFinite(Number(v)) || Number(v) === 0) return "—";
  const n = Number(v);
  if (n >= 1e6 || n < 1e-4) return n.toExponential(3);
  return n.toLocaleString("en-US", { maximumSignificantDigits: 5 });
};
const shortAddr = (a = "") => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);
const esc = (v = "") => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const chainName = (c) => CHAIN_NAMES[c] || c;

function statCard(label, value, detail = "", valueClass = "") {
  return `<div class="stat"><span>${esc(label)}</span><strong class="${valueClass}">${value}</strong>${detail ? `<small>${esc(detail)}</small>` : ""}</div>`;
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

/* ── identity (titles come from the input and the token's own symbol) ── */
function renderIdentity() {
  const { token, chain, display } = state.config;
  const t = state.data?.token || {};
  const label = display.name ? `${display.name}${t.symbol ? ` (${t.symbol})` : ""}` : t.symbol || shortAddr(token);
  document.title = `${t.symbol || shortAddr(token)} pools on ${chainName(chain)} · Pool Monitor`;
  $("#pageToken").textContent = `${t.symbol || shortAddr(token)} · ${chainName(chain)}`;
  $("#tokenTitle").textContent = label;
  $("#chainLabel").textContent = chainName(chain);
  $("#tokenAddr").textContent = token;
  $("#caseNote").textContent = display.note || "";
  $("#footerChain").textContent = `x-chain: ${chain}`;
  const mark = $("#tokenMark");
  if (t.logo) {
    mark.innerHTML = `<img src="${esc(t.logo)}" alt="" onerror="this.remove()">`;
  } else {
    mark.textContent = (t.symbol || "?").slice(0, 3);
  }
  const explorer = EXPLORERS[chain];
  $("#explorerLink").hidden = !explorer;
  if (explorer) $("#explorerLink").href = `${explorer}${token}`;
  $("#birdeyeLink").href = `https://birdeye.so/token/${encodeURIComponent(token)}?chain=${encodeURIComponent(chain)}`;
}

/* ── pool monitor (source renderPools, for one token) ── */
function renderStats() {
  const p = state.data.pools;
  const top = (p.by_counter || [])[0];
  $("#poolStats").innerHTML = [
    statCard("Pool TVL", money(p.total_tvl), `${integer(p.aggregated_pools)} deepest pools`),
    statCard("Vol 24h", money(p.volume24h), `${integer(p.trades24h)} trades`),
    statCard("Markets", p.total_markets == null ? "—" : integer(p.total_markets), "listed by Birdeye"),
    statCard(top ? `${top.asset}-paired` : "Top pair asset", top ? `${num(top.share).toFixed(0)}%` : "—", "of pool liquidity", "pos"),
  ].join("");
}
function renderCounters() {
  const counters = state.data.pools.by_counter || [];
  const top = counters.slice(0, 6).map((c) => ({ name: c.asset, liq: num(c.liquidity), share: num(c.share) }));
  const rest = counters.slice(6);
  if (rest.length) top.push({ name: `+${rest.length} more`, liq: rest.reduce((s, c) => s + num(c.liquidity), 0), share: rest.reduce((s, c) => s + num(c.share), 0) });
  const maxShare = Math.max(...top.map((r) => r.share), 1);
  $("#poolCounters").innerHTML = top.length
    ? top.map((r) => `<div class="counter-row"><span class="cname" title="${esc(r.name)}">${esc(r.name)}</span><div class="counter-bar"><span style="width:${Math.max(2, (r.share / maxShare) * 100).toFixed(1)}%"></span></div><span class="counter-val"><b>${money(r.liq)}</b> · ${r.share.toFixed(1)}%</span></div>`).join("")
    : `<p class="muted">No pools.</p>`;
}
function renderPoolTable() {
  const { pools, token, venues, limits } = state.data;
  const symbol = token.symbol || "token";
  document.body.classList.toggle("no-venue", !venues);
  $("#venueNote").textContent = "";
  $("#poolTableSub").textContent = `${pools.top.length} deepest of ${pools.total_markets == null ? "?" : integer(pools.total_markets)} markets · up to ${limits.pools_per_token} per read`;
  $("#poolTable tbody").innerHTML = pools.top.map((p, i) => {
    const venue = p.venue
      ? (p.venue_url ? `<a class="venue-link" href="${esc(p.venue_url)}" target="_blank" rel="noreferrer">${esc(p.venue)}</a>` : esc(p.venue))
      : `<span class="muted">—</span>`;
    const venueSource = p.source && p.source !== p.address ? `<span class="pool-id">${esc(p.source)}</span>` : "";
    return `<tr>
      <td class="right rank-cell">${i + 1}</td>
      <td><div class="pool-pair"><b>${esc(p.name || "—")}</b><span class="pill">${esc(p.counter || "?")}</span></div><code class="pool-id" title="${esc(p.address)}">${esc(shortAddr(p.address || ""))}</code>${venueSource}</td>
      <td class="venue-col">${venue}</td>
      <td class="right" title="Birdeye pool price: 1 base = ${esc(fmtRatio(p.price))} quote">${p.token_price_in_counter ? `1 ${esc(symbol)} = <b>${fmtRatio(p.token_price_in_counter)}</b> ${esc(p.counter || "")}` : "—"}</td>
      <td class="right"><b>${money(p.liquidity)}</b></td>
      <td class="right">${money(p.volume24h)}</td>
      <td class="right">${p.turnover != null ? `${p.turnover.toFixed(1)}x` : "—"}</td>
      <td class="right">${integer(p.trade24h)}</td>
      <td class="right">${integer(p.unique_wallet_24h)}</td>
    </tr>`;
  }).join("");
}

/* ── price chart (source drawer chart) ── */
function renderChart() {
  const candles = state.data.ohlcv || [];
  const empty = $("#chartEmpty");
  $("#chartDays").textContent = state.data.limits.ohlcv_days;
  state.chart?.destroy();
  state.chart = null;
  if (typeof Chart === "undefined" || candles.length < 2) {
    empty.hidden = false;
    empty.textContent = typeof Chart === "undefined"
      ? "The chart library did not load. Pool numbers above are unaffected."
      : state.data.ohlcv_error ? `No candles: ${state.data.ohlcv_error}` : "Not enough trading history for a chart yet.";
    $("#priceChart").style.display = "none";
    return;
  }
  empty.hidden = true;
  $("#priceChart").style.display = "";
  state.chart = new Chart($("#priceChart"), {
    data: {
      labels: candles.map((c) => new Date(num(c.t) * 1000).toLocaleString("en-GB", { month: "short", day: "numeric", hour: "2-digit" })),
      datasets: [
        { type: "bar", label: "Volume", data: candles.map((c) => num(c.v)), yAxisID: "vol", backgroundColor: "rgba(0,192,118,.32)", borderWidth: 0, order: 2, barPercentage: 1, categoryPercentage: 1 },
        { type: "line", label: "Price", data: candles.map((c) => num(c.c)), yAxisID: "price", borderColor: "#00FFA3", backgroundColor: "rgba(0,255,163,.06)", borderWidth: 1.6, fill: true, pointRadius: 0, tension: 0.25, order: 1 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: { backgroundColor: "#15181A", borderColor: "#404B51", borderWidth: 1, callbacks: { label: (c) => (c.dataset.label === "Price" ? `Price ${fmtPrice(c.raw)}` : `Vol ${money(c.raw, 1)}`) } },
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: "#57656E", font: { size: 9 }, maxTicksLimit: 7, maxRotation: 0 } },
        price: { position: "right", grid: { color: "rgba(87,101,110,.15)" }, ticks: { color: "#8696A0", font: { size: 9 }, callback: (v) => fmtPrice(v) } },
        vol: { position: "left", beginAtZero: true, grid: { display: false }, ticks: { color: "#57656E", font: { size: 9 }, callback: (v) => money(v, 1) } },
      },
    },
  });
}

function renderAll() {
  $("#main").hidden = false;
  renderIdentity();
  renderStats();
  renderCounters();
  renderPoolTable();
  renderChart();
  const ts = new Date(state.data.captured_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
  $("#lastUpdated").textContent = `Live · ${ts}`;
}

/* ── data ── */
async function load({ auto = false, bypassCache = false } = {}) {
  if (state.loading) return;
  state.loading = true;
  $("#reloadBtn").disabled = true;
  if (!auto) setStatus("Loading pools", "loading");
  try {
    const query = new URLSearchParams({ token: state.config.token, chain: state.config.chain });
    if (bypassCache) query.set("refresh", "1");
    const response = await fetch(`api/pools?${query}`, { cache: "no-store" });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `The pools API answered ${response.status}.`);
    state.data = body;
    showError();
    renderAll();
    setStatus(`Live · ${body.pools.aggregated_pools} pools`, "live");
  } catch (error) {
    if (state.data) {
      showError(`Refresh failed: ${error.message} The last loaded pools stay on screen.`);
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
function bindForm(presets, raw) {
  const select = $("#presetSelect");
  select.innerHTML = presets.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join("") + '<option value="">Any token…</option>';
  select.value = state.config?.presetId || "";
  const chainSelect = $("#chainSelect");
  chainSelect.innerHTML = Inputs.CHAINS.map((c) => `<option value="${c}">${esc(chainName(c))}</option>`).join("");
  chainSelect.value = state.config?.chain || (Inputs.CHAINS.includes(raw?.chain) ? raw.chain : Inputs.DEFAULT_CHAIN);
  $("#tokenInput").value = state.config?.token || raw?.token || "";
  select.addEventListener("change", () => {
    if (select.value) location.search = `?preset=${encodeURIComponent(select.value)}`;
    else $("#tokenInput").focus();
  });
  $("#tokenForm").addEventListener("submit", (event) => {
    event.preventDefault();
    try {
      const { token, chain } = Inputs.validate($("#tokenInput").value, chainSelect.value);
      $("#formError").textContent = "";
      if (state.config && token === state.config.token && chain === state.config.chain) return; // already on screen
      location.search = `?token=${encodeURIComponent(token)}&chain=${encodeURIComponent(chain)}`;
    } catch (problem) {
      $("#formError").textContent = problem.message;
    }
  });
  $("#reloadBtn").addEventListener("click", () => state.config && load({ bypassCache: true }));
}

if (typeof Chart !== "undefined") {
  Chart.defaults.color = "#8696A0";
  Chart.defaults.font.family = "Geist, sans-serif";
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
  renderIdentity();
  await load();
  setInterval(() => { if (document.visibilityState === "visible") load({ auto: true }); }, AUTO_REFRESH_MS);
})();
