"use strict";
// Money Flow: six cards for one Solana token, each loaded from its own route so any card can run alone (?cards=).
// Cards 1-4 are the original concept's four money-flow surfaces; 5 (Wallet Tags Tracker) and 6 (Smart Money list) are new.
const DOCS = "https://docs.birdeye.so/reference/";
const CARD_INFO = {
  flow: { n: 1, title: "Token Money Flow", route: "flow", doc: `${DOCS}post-defi-v3-token-money-flow`, endpoint: "POST /defi/v3/token/money-flow" },
  overview: { n: 2, title: "Token Overview + Money Flow", route: "overview", doc: `${DOCS}get-defi-token_overview`, endpoint: "GET /defi/token_overview?includes=money_flow" },
  trade: { n: 3, title: "Trade Data + Money Flow", route: "trade", doc: `${DOCS}get-defi-v3-token-trade-data-single`, endpoint: "GET /defi/v3/token/trade-data/single?includes=money_flow" },
  batch: { n: 4, title: "Trade Data (Batch) + Money Flow", route: "batch", doc: `${DOCS}get-defi-v3-token-trade-data-multiple`, endpoint: "GET /defi/v3/token/trade-data/multiple?includes=money_flow" },
  tags: { n: 5, title: "Wallet Tags Tracker", route: "tags", doc: `${DOCS}get-token-v1-wallet-tags-tracker`, endpoint: "GET /token/v1/wallet-tags-tracker" },
  "smart-list": { n: 6, title: "Smart Money token list", route: "smart-list", doc: `${DOCS}get-smart-money-v1-token-list`, endpoint: "GET /smart-money/v1/token/list" },
};
const TAG_LABEL = { all: "All traders", smart_money: "Smart money", kol: "KOL", whales: "Whales", smart_trader: "Smart money (smart_trader)", sniper: "Snipers", dev: "Dev" };
const TAG_CLASS = { all: "all", smart_money: "smart", smart_trader: "smart", kol: "kol", whales: "whale", sniper: "whale", dev: "whale" };

const state = { config: null, data: {}, loading: 0 };

/* ── helpers ── */
const $ = (s, el = document) => el.querySelector(s);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const esc = (v = "") => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sign = (v) => (v > 0 ? "+" : v < 0 ? "−" : "");
const usd = (v, signed = true) => {
  if (v == null) return "—";
  const n = num(v), a = Math.abs(n), s = signed ? sign(n) : n < 0 ? "−" : "";
  if (a < 0.005) return "$0";
  if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(1)}K`;
  return `${s}$${a.toFixed(a && a < 10 ? 2 : 0)}`;
};
const price = (v) => (v == null ? "—" : num(v) >= 1 ? `$${num(v).toLocaleString("en-US", { maximumFractionDigits: 2 })}` : `$${num(v).toPrecision(4)}`);
const pct = (v) => (v == null ? "—" : `${sign(num(v))}${Math.abs(num(v)).toFixed(1)}%`);
const int = (v) => (v == null ? "—" : Math.round(num(v)).toLocaleString("en-US"));
const share = (part, whole) => (num(whole) ? `${((num(part) / num(whole)) * 100).toFixed(1)}%` : "—");
const wallets = (n) => `${int(n)} wallet${Math.round(num(n)) === 1 ? "" : "s"}`;
const shortAddr = (a = "") => (a.length > 14 ? `${a.slice(0, 5)}…${a.slice(-4)}` : a);
const hhmm = (t) => new Date(t * 1000).toISOString().slice(11, 16);

function setStatus(text, mode = "ready") {
  $("#statusText").textContent = text;
  $("#statusDot").className = `dot ${mode}`;
}
function showError(message = "") {
  $("#errorBox").textContent = message;
  $("#errorBox").className = `banner${message ? " show" : ""}`;
}

/* ── card shells ── */
function shell(id) {
  const info = CARD_INFO[id];
  const el = document.createElement("article");
  el.className = `card mf-card mf-${id}`;
  el.id = `card-${id}`;
  el.innerHTML = `<div class="card-title"><div><strong>${String(info.n).padStart(2, "0")} · ${esc(info.title)}</strong><h3>${esc(info.endpoint)}</h3></div>
    <a class="endpoint-btn" href="${info.doc}" target="_blank" rel="noreferrer">Docs</a></div><div class="card-body"><p class="muted">Loading…</p></div>`;
  return el;
}
const body = (id) => $(`#card-${id} .card-body`);
const cardError = (id, message) => { body(id).innerHTML = `<p class="card-error">${esc(message)}</p>`; };

/* ── card 1: Token Money Flow ── */
function flowRow(tag, d) {
  const total = d.buy + d.sell, bp = total ? (d.buy / total) * 100 : 50, cls = TAG_CLASS[tag];
  return `<div class="flow"><div class="name"><b><span class="sw ${cls}"></span>${esc(TAG_LABEL[tag] || tag)}</b><span>${usd(d.net)} net</span></div>
    <div class="bar">${total ? `<i class="buy ${cls}" style="width:${bp}%"></i><i class="sell" style="width:${100 - bp}%"></i>` : '<i class="sell" style="width:100%;opacity:.35"></i>'}</div>
    <div class="legs"><span>Buy ${usd(d.buy, false)} · ${wallets(d.traderBuy)} · ${int(d.txBuy)} tx</span><span>Sell ${usd(d.sell, false)} · ${wallets(d.traderSell)}</span></div></div>`;
}
function renderFlow(d, frame = d.frames.includes("24h") ? "24h" : d.frames[d.frames.length - 1]) {
  const mf = d.moneyFlow;
  body("flow").innerHTML = `
    <div class="stat-row two"><div class="stat"><span>Smart money net · ${esc(frame)}</span><strong>${usd(mf.smart_money[frame].net)}</strong></div>
    <div class="stat"><span>KOL net · ${esc(frame)}</span><strong>${usd(mf.kol[frame].net)}</strong></div></div>
    <div class="tabs" role="group" aria-label="Time frame">${d.frames.map((f) => `<button type="button" aria-pressed="${f === frame}" data-f="${esc(f)}">${esc(f)}</button>`).join("")}</div>
    ${["smart_money", "kol", "whales"].map((t) => flowRow(t, mf[t][frame])).join("")}
    <p class="foot">All traders ${usd(mf.all[frame].net)} net · ${int(mf.all[frame].traderBuy)} buyers. One wallet can be in several cohorts, so the rows do not add up.</p>`;
  body("flow").querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => renderFlow(d, b.dataset.f)));
}

/* ── card 2: Overview + money flow per frame ── */
function renderOverview(d) {
  const F = d.frames;
  const flowLine = (tag) => `<tr><td><span class="sw ${TAG_CLASS[tag]}"></span> ${esc(TAG_LABEL[tag])} net</td>${F.map((f) => `<td class="right">${d.moneyFlow[tag]?.[f] ? usd(d.moneyFlow[tag][f].net) : "—"}</td>`).join("")}</tr>`;
  body("overview").innerHTML = `
    <div class="stat-row"><div class="stat"><span>Price</span><strong>${price(d.price)}</strong><small>${pct(d.priceChange24h)} 24h</small></div>
    <div class="stat"><span>Market cap</span><strong>${usd(d.marketCap, false)}</strong></div>
    <div class="stat"><span>Liquidity</span><strong>${usd(d.liquidity, false)}</strong></div>
    <div class="stat"><span>Holders</span><strong>${int(d.holders)}</strong></div></div>
    <table class="mini"><thead><tr><th>Per frame</th>${F.map((f) => `<th class="right">${esc(f)}</th>`).join("")}</tr></thead><tbody>
    <tr><td>Price change</td>${F.map((f) => `<td class="right">${pct(d.byFrame[f]?.priceChange)}</td>`).join("")}</tr>
    <tr><td>Volume</td>${F.map((f) => `<td class="right">${usd(d.byFrame[f]?.volume, false)}</td>`).join("")}</tr>
    ${d.money_flow_returned ? ["smart_money", "kol", "whales"].map(flowLine).join("") : `<tr><td colspan="${F.length + 1}" class="muted">Birdeye returned no money flow in this overview.</td></tr>`}
    </tbody></table>`;
}

/* ── card 3: Trade Data + money flow, one window ── */
function renderTrade(d, side = "buy") {
  const buy = side === "buy", m = d.moneyFlow, w = d.window;
  const all = { wallets: buy ? d.uniqueBuyers : d.uniqueSellers, trades: buy ? d.trades.buy : d.trades.sell, volume: buy ? d.volumeBuy : d.volumeSell };
  const co = (x) => (x ? { wallets: buy ? x.traderBuy : x.traderSell, trades: buy ? x.txBuy : x.txSell, volume: buy ? x.buy : x.sell } : { wallets: null, trades: null, volume: null });
  const sm = co(m.smart_money), kl = co(m.kol);
  const row = (label, key, fmt) => `<tr><td>${label}</td><td class="right">${fmt(all[key])}</td><td class="right">${fmt(sm[key])}<small>${share(sm[key], all[key])}</small></td><td class="right">${fmt(kl[key])}<small>${share(kl[key], all[key])}</small></td></tr>`;
  body("trade").innerHTML = `
    <div class="stat-row two"><div class="stat"><span>Unique buyers · ${esc(w)}</span><strong>${int(d.uniqueBuyers)}</strong><small>${pct(d.uniqueBuyersChange)}</small></div>
    <div class="stat"><span>Unique sellers · ${esc(w)}</span><strong>${int(d.uniqueSellers)}</strong><small>${pct(d.uniqueSellersChange)}</small></div></div>
    <div class="tabs" role="group" aria-label="Side">${["buy", "sell"].map((x) => `<button type="button" aria-pressed="${x === side}" data-s="${x}">${x === "buy" ? "Buy side" : "Sell side"}</button>`).join("")}</div>
    <table class="mini"><thead><tr><th>${esc(w)} · ${side} side</th><th class="right">All traders</th><th class="right">Smart money</th><th class="right">KOL</th></tr></thead><tbody>
    ${row("Wallets", "wallets", int)}${row("Trades", "trades", int)}${row(buy ? "Buy volume" : "Sell volume", "volume", (v) => usd(v, false))}
    <tr><td>Net flow</td><td class="right">${d.volumeBuy == null ? "—" : usd(num(d.volumeBuy) - num(d.volumeSell))}</td><td class="right">${m.smart_money ? usd(m.smart_money.net) : "—"}</td><td class="right">${m.kol ? usd(m.kol.net) : "—"}</td></tr>
    </tbody></table>`;
  body("trade").querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => renderTrade(d, b.dataset.s)));
}

/* ── card 4: batch board ── */
function renderBatch(d) {
  const skipped = d.skipped.length ? `<p class="foot">No smart money row for ${esc(d.window)}: ${d.skipped.map((s) => esc(s.symbol || shortAddr(s.address))).join(", ")}.</p>` : "";
  body("batch").innerHTML = d.board.length
    ? `<table class="mini"><thead><tr><th>${esc(d.window)} · token</th><th class="right">Volume</th><th class="right">Smart money net</th><th class="right">KOL net</th></tr></thead><tbody>
      ${d.board.map((r) => `<tr><td><b>${esc(r.symbol || shortAddr(r.address))}</b></td><td class="right">${usd(r.volume, false)}<small>${int(r.uniqueBuyers)} buyers</small></td>
      <td class="right ${r.smartNet >= 0 ? "pos" : "neg"}">${usd(r.smartNet)}<small>${share(r.smartBuy, r.volumeBuy)} of buys</small></td>
      <td class="right">${usd(r.kolNet)}<small>${share(r.kolBuy, r.volumeBuy)} of buys</small></td></tr>`).join("")}</tbody></table>
      <p class="foot">${d.tokens.length} tokens in one call (max ${d.max_per_call}), sorted by smart money net.</p>${skipped}`
    : `<p class="muted">None of these tokens has a smart money row for ${esc(d.window)}.</p>${skipped}`;
}

/* ── card 5: Wallet Tags Tracker ── */
function renderTags(d) {
  if (!d.supported) { body("tags").innerHTML = `<p class="note">${esc(d.note)}</p>`; return; }
  const max = Math.max(1, ...d.tags.flatMap((t) => d.series[t].map((b) => Math.abs(b.net))));
  const lane = (tag) => {
    const s = d.series[tag], t = d.totals[tag];
    const bars = s.length
      ? s.map((b) => `<i class="${b.net >= 0 ? `up ${TAG_CLASS[tag]}` : "down"}" style="height:${Math.max(4, (Math.abs(b.net) / max) * 100).toFixed(1)}%" title="${hhmm(b.t)} UTC · buy ${usd(b.buy, false)} · sell ${usd(b.sell, false)} · net ${usd(b.net)}"></i>`).join("")
      : '<span class="muted">No trades by this cohort in the window.</span>';
    return `<div class="lane"><div class="name"><b><span class="sw ${TAG_CLASS[tag]}"></span>${esc(TAG_LABEL[tag] || tag)}</b><span>${usd(t.net)} net · buy ${usd(t.buy, false)} · sell ${usd(t.sell, false)}</span></div><div class="spark">${bars}</div></div>`;
  };
  body("tags").innerHTML = `${d.tags.map(lane).join("")}
    <p class="foot">Last ${d.hours} h in ${esc(d.frame)} buckets, one bar per bucket with trades (net = buy − sell). Tags overlap, so never add the lanes together.</p>`;
}

/* ── card 6: Smart Money token list ── */
function renderSmartList(d) {
  const mine = state.config.address;
  const rank = d.token ? (d.rank ? `This token is #${d.rank} of ${d.list.length} on the list.` : `This token is not in the top ${d.list.length} of this list.`) : "";
  body("smart-list").innerHTML = d.empty
    ? `<p class="muted">Birdeye returned an empty Smart Money list for ${esc(d.interval)}.</p>`
    : `<p class="note">${esc(rank)} Interval ${esc(d.interval)} · sorted by ${esc(d.sort)} · style ${esc(d.style)}.</p>
      <div class="table-wrap short"><table class="mini"><thead><tr><th>#</th><th>Token</th><th class="right">Smart traders</th><th class="right">List net flow</th><th class="right">Volume</th><th class="right">Market cap</th></tr></thead><tbody>
      ${d.list.map((r, i) => `<tr class="${r.address === mine ? "hit" : ""}"><td class="rank-cell">${i + 1}</td><td><b>${esc(r.symbol || shortAddr(r.address))}</b><small>${esc(r.styles.join(", "))}</small></td>
      <td class="right">${int(r.smartTraders)}</td><td class="right">${usd(r.netFlow)}</td><td class="right">${usd(r.volume, false)}</td><td class="right">${usd(r.marketCap, false)}</td></tr>`).join("")}</tbody></table></div>
      <p class="foot">"List net flow" is this list's own metric. It is not the smart money net of cards 1 to 4, and the two can differ by orders of magnitude on the same token.</p>`;
}

const RENDER = { flow: renderFlow, overview: renderOverview, trade: renderTrade, batch: renderBatch, tags: renderTags, "smart-list": renderSmartList };

function query(id) {
  const c = state.config, q = new URLSearchParams({ chain: c.chain });
  if (id !== "batch") q.set("address", c.address);
  if (id === "flow") q.set("frames", c.frames.join(","));
  if (id === "overview") q.set("frames", c.overview_frames.join(","));
  if (id === "trade" || id === "batch") q.set("window", c.window);
  if (id === "batch") q.set("tokens", c.tokens.join(","));
  if (id === "tags") { q.set("tags", c.tags.join(",")); q.set("hours", String(c.hours)); }
  if (id === "smart-list") { q.set("interval", c.interval); q.set("sort", c.sort); q.set("style", c.style); }
  return q;
}

async function loadCard(id, refresh = false) {
  state.loading += 1;
  try {
    // Reload is a POST: a live read past the shared 60 s cache that a GET (or a link) always gets
    const response = await fetch(`api/${CARD_INFO[id].route}?${query(id)}`, { method: refresh ? "POST" : "GET", cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `The ${id} API answered ${response.status}.`);
    RENDER[id](data);
    state.data[id] = data;
    return true;
  } catch (error) {
    if (state.data[id]) { body(id).insertAdjacentHTML("afterbegin", `<p class="card-error">Refresh failed: ${esc(error.message)} The last data stays below.</p>`); }
    else cardError(id, error.message);
    return false;
  } finally {
    state.loading -= 1;
  }
}

async function loadIdentity() {
  const c = state.config;
  try {
    const r = await fetch(`api/token?${new URLSearchParams({ address: c.address, chain: c.chain })}`);
    const t = r.ok ? await r.json() : {};
    const label = t.symbol || c.display.title || shortAddr(c.address);
    $("#tokenTitle").textContent = t.name ? `${t.name} (${t.symbol})` : label;
    $("#pageToken").textContent = label;
    document.title = `${label} money flow · Birdeye Data`;
    if (t.logo) $("#tokenMark").innerHTML = `<img src="${esc(t.logo)}" alt="" onerror="this.remove()">`;
    else $("#tokenMark").textContent = label.slice(0, 3);
  } catch {
    $("#tokenTitle").textContent = shortAddr(c.address);
  }
}

async function loadAll(refresh = false) {
  $("#reloadBtn").disabled = true;
  setStatus("Loading cards", "loading");
  const results = await Promise.all(state.config.cards.map((id) => loadCard(id, refresh)));
  const ok = results.filter(Boolean).length;
  setStatus(ok === results.length ? `Live · ${ok} cards` : `${ok} of ${results.length} cards loaded`, ok === results.length ? "live" : "warning");
  $("#reloadBtn").disabled = false;
}

function bindForm(presets, raw) {
  const select = $("#presetSelect");
  select.innerHTML = presets.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join("") + '<option value="">Any token…</option>';
  select.value = state.config?.presetId || "";
  $("#addressInput").value = state.config?.address || raw?.address || "";
  $("#tokensInput").value = (state.config?.tokens || []).join(", ");
  select.addEventListener("change", () => { if (select.value) location.search = `?preset=${encodeURIComponent(select.value)}`; else $("#addressInput").focus(); });
  $("#tokenForm").addEventListener("submit", (event) => {
    event.preventDefault();
    try {
      const address = Inputs.address($("#addressInput").value);
      const tokens = Inputs.tokens($("#tokensInput").value);
      $("#formError").textContent = "";
      const q = new URLSearchParams(location.search);
      q.set("address", address);
      q.delete("token");
      q.set("tokens", tokens.join(","));
      location.search = `?${q}`;
    } catch (problem) {
      $("#formError").textContent = problem.message;
    }
  });
  $("#reloadBtn").addEventListener("click", () => state.config && loadAll(true));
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
  const c = state.config;
  $("#tokenAddr").textContent = c.address;
  $("#caseNote").textContent = c.display.note || "";
  $("#cards").append(...c.cards.map(shell));
  loadIdentity();
  await loadAll();
})();
