"use strict";
// Token Screener: tokens by market-cap tier and quality gate, live from /api/screen.
// Tier cards, score pills and reasons follow the source terminal's rankings; inputs come from inputs.js.
const AUTO_REFRESH_MS = 120_000;
const CHAIN_NAMES = { base: "Base", solana: "Solana", ethereum: "Ethereum", bsc: "BNB Chain", arbitrum: "Arbitrum", optimism: "Optimism", polygon: "Polygon", avalanche: "Avalanche", zksync: "zkSync", monad: "Monad" };
const CHECK_NAMES = { identity_complete: "identity", market_data: "price + market cap", recent_trade: "recent trade", holder_floor: "holder floor", holder_sanity: "holder ceiling", active_traders: "active traders", market_cap_floor: "market-cap floor" };
const TIER_ORDER = ["fresh", "large", "mid", "emerging"];

const state = { config: null, data: null, loading: false };

/* ── helpers ── */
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
const pct = (v) => (has(v) ? `${num(v) > 0 ? "+" : ""}${num(v).toFixed(1)}%` : "—");
const signClass = (v) => (!has(v) ? "muted" : num(v) >= 0 ? "positive" : "negative");
const shortAddr = (a = "") => (a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);
const esc = (v = "") => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const chainName = (c) => CHAIN_NAMES[c] || c;
const birdeyeToken = (a) => `https://birdeye.so/token/${encodeURIComponent(a)}?chain=${encodeURIComponent(state.config.inputs.chain)}`;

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

/* ── render ── */
function renderHead() {
  const { inputs, display } = state.config;
  const name = display.name || `${Inputs.UNIVERSES[inputs.universe]} on ${chainName(inputs.chain)}`;
  document.title = `${name} · Token Screener`;
  $("#pageLabel").textContent = `· ${chainName(inputs.chain)}`;
  $("#title").textContent = name;
  $("#caseNote").textContent = display.note || "";
  if (!state.data) return;
  const { universe, totals, failures } = state.data;
  $("#universeChip").textContent = `${universe.source}: ${universe.rule} · ${integer(universe.birdeye_calls)} Birdeye calls`;
  $("#stats").innerHTML = [
    statCard("Universe", integer(universe.seen), universe.list_total ? `of ${integer(universe.list_total)} launched` : "tokens read"),
    statCard("With market data", integer(totals.tracked), `${integer(totals.untiered)} below the floor`),
    statCard("Qualified", integer(totals.qualified), "pass every gate", "pos"),
    statCard("Watch", integer(totals.watch), "fail at least one gate"),
  ].join("");
  const fails = Object.entries(failures).sort((a, b) => b[1] - a[1]);
  $("#failures").innerHTML = fails.length
    ? `<span class="gate-title">Failed gates</span>${fails.map(([k, n]) => `<span class="gate-chip">${esc(CHECK_NAMES[k] || k)} <b>${integer(n)}</b></span>`).join("")}`
    : `<span class="gate-title">Every token passed every gate.</span>`;
  $("#disclaimer").textContent = state.data.disclaimer;
  $("#footerSource").textContent = state.data.source;
}

function tierCard(key, tier) {
  const rows = tier.tokens.map((t, i) => `<tr>
      <td class="right rank-cell">${i + 1}</td>
      <td><div class="token-cell">${logoCell(t)}<div class="token-id"><a class="ticker-link" href="${birdeyeToken(t.address)}" target="_blank" rel="noreferrer">${esc(t.symbol || shortAddr(t.address))}</a>${t.type ? ` <span class="type-badge">${esc(t.type)}</span>` : ""}<small title="${esc(t.address)}">${esc((t.name || "").slice(0, 28))} · ${esc(shortAddr(t.address))}</small></div></div></td>
      <td class="right"><span class="score">${t.quality.score.toFixed(0)}</span></td>
      <td class="right"><b>${money(t.market_cap)}</b></td>
      <td class="right">${money(t.volume_24h)}</td>
      <td class="right ${signClass(t.price_change_24h)}">${pct(t.price_change_24h)}</td>
      <td class="right">${money(t.liquidity)}</td>
      <td class="reasons">${t.quality.reasons.map(esc).join(" · ")}</td>
    </tr>`).join("");
  return `<article class="card tier-card">
    <div class="card-title">
      <div><strong>${esc(tier.label)}</strong><h3>${esc(tier.range)}</h3></div>
      <span class="chip">${integer(tier.qualified)} qualified / ${integer(tier.observed)} in tier</span>
    </div>
    ${tier.tokens.length ? `<div class="table-wrap"><table><thead><tr><th class="right">#</th><th>Token</th><th class="right">Score</th><th class="right">Mkt cap</th><th class="right">Vol 24h</th><th class="right">24h</th><th class="right">Liquidity</th><th>Why</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : `<p class="empty">${tier.observed ? "Tokens in this tier, but none passed every gate." : "No token in this tier."}</p>`}
  </article>`;
}

function renderAll() {
  $("#main").hidden = false;
  renderHead();
  $("#tiers").innerHTML = TIER_ORDER.map((k) => tierCard(k, state.data.tiers[k])).join("");
  const ts = new Date(state.data.captured_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
  $("#lastUpdated").textContent = `Live · ${ts}`;
}

/* ── data ── */
// A preset loads with a GET and refreshes on its own. A screen of your own runs only by a POST from
// the Screen or Reload button (a link never starts one), within the server's caps.
const limitsText = (l) => `Presets load on their own and refresh every 2 minutes while this tab is visible. A screen of your own runs only when you press Screen or Reload: at most ${l.pages} pages of 100 tokens and ${l.maxCalls} Birdeye calls per screen, ${l.buildsPerHour} screens an hour per visitor.`;
function showLimits(limits) {
  if (limits) $("#capHint").textContent = limitsText(limits);
}

async function load({ auto = false, start = false } = {}) {
  if (state.loading) return;
  state.loading = true;
  $("#reloadBtn").disabled = true;
  if (!auto) setStatus("Screening", "loading");
  try {
    const response = start
      ? await fetch("api/screen", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(state.config.inputs), cache: "no-store" })
      : await fetch(`api/screen?${new URLSearchParams(state.config.inputs)}`, { cache: "no-store" });
    const body = await response.json().catch(() => ({}));
    showLimits(body.limits);
    if (response.status === 409 && body.status === "not_started") {
      $("#main").hidden = !state.data;
      showError(`${body.error} Check the settings above, then press Screen.`, "info");
      setStatus("Not run", "warning");
      return;
    }
    if (!response.ok) throw new Error(body.error || `The screener API answered ${response.status}.`);
    state.data = body;
    showError();
    renderAll();
    setStatus(`Live · ${body.totals.qualified} qualified`, "live");
  } catch (error) {
    if (state.data) {
      showError(`Refresh failed: ${error.message} The last screen stays on screen.`);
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
  const cfg = state.config?.inputs || raw || {};
  $("#presetSelect").innerHTML = presets.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join("") + '<option value="">Custom…</option>';
  $("#presetSelect").value = state.config?.presetId || "";
  $("#universeSelect").innerHTML = Object.entries(Inputs.UNIVERSES).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("");
  $("#universeSelect").value = Inputs.UNIVERSES[cfg.universe] ? cfg.universe : "birdeye";
  $("#chainSelect").innerHTML = Inputs.CHAINS.map((c) => `<option value="${c}">${esc(chainName(c))}</option>`).join("");
  $("#chainSelect").value = Inputs.CHAINS.includes(cfg.chain) ? cfg.chain : "solana";
  $("#sortSelect").innerHTML = Object.entries(Inputs.SORTS).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("");
  $("#sortSelect").value = Inputs.SORTS[cfg.sort] ? cfg.sort : "volume_24h_usd";
  $$("[data-field]").forEach((el) => { el.value = cfg[el.dataset.field] ?? Inputs.NUMBERS[el.dataset.field][2]; });
  $("#presetSelect").addEventListener("change", (e) => {
    if (e.target.value) location.search = `?preset=${encodeURIComponent(e.target.value)}`;
  });
  $("#screenForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const raw = { universe: $("#universeSelect").value, chain: $("#chainSelect").value, sort: $("#sortSelect").value };
    $$("[data-field]").forEach((el) => { raw[el.dataset.field] = el.value; });
    try {
      const next = Inputs.validate(raw);
      // keep only values that differ from the defaults, so the URL stays short
      for (const [k, [, , d]] of Object.entries(Inputs.NUMBERS)) if (Number(next[k]) === d) delete next[k];
      if (next.sort === "volume_24h_usd" || next.universe === "otc") delete next.sort;
      $("#formError").textContent = "";
      // the address names the screen; the screen itself starts here, with a POST
      history.replaceState(null, "", `${location.pathname}?${new URLSearchParams(next)}`);
      state.config = { inputs: Inputs.validate(raw), display: {}, presetId: null };
      state.data = null;
      $("#presetSelect").value = "";
      renderHead();
      load({ start: true });
    } catch (problem) {
      $("#formError").textContent = problem.message;
    }
  });
  $("#reloadBtn").addEventListener("click", () => state.config && load({ start: !state.config.presetId }));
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
  showLimits({ pages: 5, maxCalls: 40, buildsPerHour: 6 }); // the server's answer replaces these
  if (resolved.error) {
    $("#main").hidden = true;
    setStatus("Invalid input", "warning");
    showError(resolved.error);
    return;
  }
  renderHead();
  await load();
  // presets only: a screen of your own refreshes when Reload is pressed
  setInterval(() => { if (document.visibilityState === "visible" && state.config?.presetId) load({ auto: true }); }, AUTO_REFRESH_MS);
})();
