"use strict";
// Exit Liquidity Card: for each token, how much you could sell into the quality-asset side of its pools.
// Split from the source terminal's "Exit liq" column and stat; inputs come from inputs.js.

const CHAIN_NAMES = { base: "Base", solana: "Solana", ethereum: "Ethereum", bsc: "BNB Chain", arbitrum: "Arbitrum", optimism: "Optimism", polygon: "Polygon", avalanche: "Avalanche", zksync: "zkSync", monad: "Monad", robinhood: "Robinhood Chain" };
const SOURCE_LABELS = {
  birdeye: "Birdeye exit liquidity",
  pool_counter: "Pool estimate",
  unavailable: "Not available",
  no_pools: "No pools",
  error: "Read failed",
};
const POOLS_SHOWN = 5;

const state = { config: null, data: null, loading: false };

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
const fmtPrice = (p) => {
  const n = num(p);
  if (!n) return "—";
  if (n >= 1) return `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (n >= 0.01) return `$${n.toFixed(4)}`;
  if (n >= 0.0001) return `$${n.toFixed(6)}`;
  return `$${n.toPrecision(3)}`;
};
const pctText = (r) => (r == null ? "—" : `${(r * 100).toFixed(r >= 0.1 ? 0 : 1)}%`);
const shortAddr = (a = "") => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);
const esc = (v = "") => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const chainName = (c) => CHAIN_NAMES[c] || c;
// source healthClass thresholds, applied to exit ÷ liquidity
const shareClass = (r) => (r == null ? "low" : r >= 0.15 ? "good" : r >= 0.05 ? "mid" : "low");

function statCard(label, value, detail = "", valueClass = "") {
  return `<div class="stat"><span>${esc(label)}</span><strong class="${valueClass}">${value}</strong>${detail ? `<small>${esc(detail)}</small>` : ""}</div>`;
}
function setStatus(text, mode = "ready") {
  $("#statusText").textContent = text;
  $("#statusDot").className = `dot ${mode}`;
}
function showError(message = "") {
  const box = $("#errorBox");
  box.textContent = message;
  box.classList.toggle("show", Boolean(message));
}

/* ── identity (titles come from the inputs) ── */
function renderIdentity() {
  const { tokens, chain, display } = state.config;
  const first = state.data?.tokens?.[0];
  const scope = display.title || (tokens.length === 1 ? (first?.symbol || shortAddr(tokens[0])) : `${tokens.length} tokens`);
  document.title = `${scope} · Exit Liquidity Card`;
  $("#pageScope").textContent = `${scope} · ${chainName(chain)}`;
  $("#summaryTitle").textContent = `Exit liquidity · ${scope}`;
  $("#caseNote").textContent = display.note || "";
  $("#footerChain").textContent = `x-chain: ${chain}`;
}

function renderSummary() {
  const { summary, assets, birdeye_exit: be, limits } = state.data;
  const share = summary.total_liquidity ? summary.total_exit_liquidity / summary.total_liquidity : null;
  $("#summarySub").textContent = `${summary.tokens} token${summary.tokens === 1 ? "" : "s"} on ${chainName(state.data.chain)} · ranked by exit liquidity`;
  $("#summaryStats").innerHTML = [
    statCard("Exit liquidity", money(summary.total_exit_liquidity), "real exitable", "pos"),
    statCard("Liquidity", money(summary.total_liquidity), "all pools, token-level"),
    statCard("Exit / liquidity", pctText(share), "how much is real money"),
    statCard("Sources", `${summary.from_birdeye} / ${summary.from_pools}`, `Birdeye / pool estimate${summary.unavailable ? ` · ${summary.unavailable} n/a` : ""}`),
  ].join("");
  $("#assetList").textContent = assets.join(", ");
  $("#poolLimit").textContent = limits.pools_per_token;
  $("#birdeyeNote").textContent = be.available ? "" : `Birdeye's exit-liquidity endpoint does not cover this chain (${be.note}); cards use the pool estimate where Birdeye reports both sides of each pool.`;
}

function poolList(t) {
  if (t.exit_source === "unavailable") return `<p class="exit-hint">Birdeye does not report the two sides of each pool on this chain, so the pool estimate cannot be made.</p>`;
  if (t.exit_source === "no_pools") return `<p class="exit-hint">Birdeye lists no pools for this token.</p>`;
  if (t.exit_source === "error") return `<p class="exit-hint">Could not read this token's pools: ${esc(t.pools_error)} Press Reload to try again.</p>`;
  const counted = t.pools.filter((p) => p.counted);
  if (!counted.length) {
    return `<p class="exit-hint">None of the ${t.pools_read} pools read pair the token with a listed exit asset.</p>`;
  }
  const rows = counted.slice(0, POOLS_SHOWN).map((p) => `<li><span class="pill">${esc(p.counter || "?")}</span><span class="pname" title="${esc(p.pool || "")}">${esc(p.name || shortAddr(p.pool || ""))}</span><b>${money(p.counter_liquidity)}</b></li>`).join("");
  const more = counted.length > POOLS_SHOWN ? `<li class="more">+${counted.length - POOLS_SHOWN} more counted pools</li>` : "";
  return `<ul class="exit-pools">${rows}${more}</ul>`;
}

function renderCards() {
  const { tokens, chain } = state.data;
  $("#exitCards").innerHTML = tokens.map((t, i) => {
    const share = t.exit_share;
    const width = share == null ? 0 : Math.max(2, Math.min(100, share * 100));
    const logo = t.logo
      ? `<img class="token-logo" src="${esc(t.logo)}" alt="" loading="lazy" data-ph="${esc((t.symbol || "?").slice(0, 3))}">`
      : `<span class="token-logo ph">${esc((t.symbol || "?").slice(0, 3))}</span>`;
    const birdeyeUrl = `https://birdeye.so/token/${encodeURIComponent(t.address)}?chain=${encodeURIComponent(chain)}`;
    return `<article class="card exit-card">
      <div class="exit-head">
        <span class="rank">${i + 1}</span>${logo}
        <div class="exit-id"><a class="ticker-link" href="${birdeyeUrl}" target="_blank" rel="noreferrer">${esc(t.symbol || shortAddr(t.address))}</a><small title="${esc(t.address)}">${esc(t.name || shortAddr(t.address))}</small></div>
        <span class="source-chip ${esc(t.exit_source)}">${esc(SOURCE_LABELS[t.exit_source] || t.exit_source)}</span>
      </div>
      <div class="exit-value"><strong>${t.exit_liquidity == null ? "—" : money(t.exit_liquidity)}</strong><span>you could sell into</span></div>
      <div class="exit-meter" title="Exit liquidity ÷ total liquidity"><span class="${shareClass(share)}" style="width:${width.toFixed(1)}%"></span></div>
      <div class="exit-meta">
        <span>Liquidity <b>${t.liquidity == null ? "—" : money(t.liquidity)}</b></span>
        <span>Exit share <b class="health-chip ${shareClass(share)}">${pctText(share)}</b></span>
        <span>Price <b>${fmtPrice(t.price)}</b></span>
        <span>Mkt cap <b>${t.market_cap == null ? "—" : money(t.market_cap)}</b></span>
      </div>
      ${poolList(t)}
      <p class="exit-foot">${t.pools_read} of ${t.markets_total == null ? "?" : t.markets_total} pools read${t.exit_source === "pool_counter" && t.birdeye_exit_liquidity == null && state.data.birdeye_exit.available ? " · Birdeye has no exit value for this token" : ""}${t.exit_source === "birdeye" && t.pool_estimate != null ? ` · pool estimate ${money(t.pool_estimate)}` : ""}</p>
    </article>`;
  }).join("");
  // a broken logo becomes the symbol's first letters (source logoCell fallback)
  document.querySelectorAll("#exitCards img.token-logo").forEach((img) => img.addEventListener("error", () => {
    const ph = Object.assign(document.createElement("span"), { className: "token-logo ph", textContent: img.dataset.ph || "?" });
    img.replaceWith(ph);
  }));
}

function renderAll() {
  $("#main").hidden = false;
  renderIdentity();
  renderSummary();
  renderCards();
  const ts = new Date(state.data.captured_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
  $("#lastUpdated").textContent = `Live · ${ts}`;
}

/* ── data ── */
async function load({ bypassCache = false } = {}) {
  if (state.loading) return;
  state.loading = true;
  $("#reloadBtn").disabled = true;
  setStatus("Loading", "loading");
  try {
    const { tokens, chain, assets } = state.config;
    const query = new URLSearchParams({ tokens: tokens.join(","), chain });
    if (assets.length) query.set("assets", assets.join(","));
    if (bypassCache) query.set("refresh", "1");
    const response = await fetch(`api/exit?${query}`, { cache: "no-store" });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `The exit-liquidity API answered ${response.status}.`);
    state.data = body;
    showError();
    renderAll();
    setStatus(`Live · ${body.summary.tokens} token${body.summary.tokens === 1 ? "" : "s"}`, "live");
  } catch (error) {
    if (state.data) {
      showError(`Refresh failed: ${error.message} The last loaded cards stay on screen.`);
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
  select.innerHTML = presets.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join("") + '<option value="">Any tokens…</option>';
  select.value = state.config?.presetId || "";
  const chainSelect = $("#chainSelect");
  chainSelect.innerHTML = Inputs.CHAINS.map((c) => `<option value="${c}">${esc(chainName(c))}</option>`).join("");
  chainSelect.value = state.config?.chain || (Inputs.CHAINS.includes(raw?.chain) ? raw.chain : Inputs.DEFAULT_CHAIN);
  $("#tokenInput").value = state.config ? state.config.tokens.join(", ") : raw?.tokens || "";
  $("#assetInput").value = state.config ? state.config.assets.join(", ") : raw?.assets || "";
  select.addEventListener("change", () => {
    if (select.value) location.search = `?preset=${encodeURIComponent(select.value)}`;
    else $("#tokenInput").focus();
  });
  $("#tokenForm").addEventListener("submit", (event) => {
    event.preventDefault();
    try {
      const { tokens, chain, assets } = Inputs.validate($("#tokenInput").value, chainSelect.value, $("#assetInput").value);
      $("#formError").textContent = "";
      const query = new URLSearchParams({ tokens: tokens.join(","), chain });
      if (assets.length) query.set("assets", assets.join(","));
      if (`?${query}` === location.search) return; // already on screen
      location.search = `?${query}`;
    } catch (problem) {
      $("#formError").textContent = problem.message;
    }
  });
  $("#reloadBtn").addEventListener("click", () => state.config && load({ bypassCache: true }));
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
  document.body.classList.toggle("embed", Boolean(resolved.embed));
  state.config = resolved.config;
  bindForm(resolved.presets, resolved.raw);
  if (resolved.error) {
    $("#main").hidden = true;
    setStatus("Invalid input", "warning");
    showError(resolved.error);
    return;
  }
  renderIdentity();
  load();
})();
