/* Pair Watch — every coin launched against one quote token on Solana · Powered by Birdeye Data
   Engine: GTA VI Coin Watch. Live: one server function, /api/pair, holds the census of the quote token's
   markets: view=snapshot (the page polls it), view=leaderboard (any page of every coin) and view=moves
   (moves split by base asset, when the input has baselines). A preset loads with GETs; a new quote token's
   census starts only with a POST from the Watch button (limited per visitor, capped in pages on the server).
   Polling pauses while the tab is hidden. Fallback: the preset's saved snapshot (api/pair?view=saved) when one was saved.
   Every word that named the case (title, headline, quote token, dates, theme notes) comes from the input. */

const PAGE = 100;

const state = {
  input: null, query: null, snapshot: null, mode: null, nextAt: null, pollTimer: null, hover: null, range: "hours", failures: 0, paused: false, starting: false,
  // leaderboard page: every coin is reachable through /api/pair?view=leaderboard; a saved snapshot holds the
  // 500 most traded and the 100 newest only
  lb: { cat: "all", sort: "volume", q: "", family: "", familyName: "", offset: 0, rows: null, total: null, live: false, key: null, req: 0, loading: false, error: null, fresh: new Set(), view: null },
  moves: { data: null, key: null, loading: false, error: null, pick: null },
  openedAt: null, openedTokens: null,
};

/* ── helpers ── */
const $ = (s, root = document) => root.querySelector(s);
const val = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const NA = '<span class="na">N/A</span>';
const esc = (v = "") => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (v, d = 1) => {
  const n = val(v);
  if (n === null) return "N/A";
  const a = Math.abs(n);
  const s = n < 0 ? "−" : "";
  if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(d)}B`;
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(d)}M`;
  if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(a >= 1e5 ? 0 : d)}K`;
  return `${s}$${a.toFixed(a >= 1 ? 0 : 2)}`;
};
const pct = (v, d = 1) => (val(v) === null ? "N/A" : `${(v * 100).toFixed(d)}%`);
const signedPct = (v) => {
  const n = val(v);
  if (n === null) return "N/A";
  const a = Math.abs(n);
  return `${n > 0 ? "+" : n < 0 ? "−" : "±"}${a >= 1000 ? Math.round(a).toLocaleString("en-US") : a.toFixed(a >= 100 ? 0 : 1)}%`;
};
// moves are fractions (0.25 = +25%)
const signedFrac = (v) => (val(v) === null ? NA : `${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(v * 100).toFixed(1)}%`);
const integer = (v) => (val(v) === null ? "N/A" : Math.round(val(v)).toLocaleString("en-US"));
const shortAddr = (a = "") => (a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);
const utc = (sec, opts = { hour: "2-digit", minute: "2-digit" }) => new Date(sec * 1000).toLocaleString("en-GB", { ...opts, timeZone: "UTC" });
const dayTime = (sec) => utc(sec, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const dayOnly = (sec) => utc(sec, { day: "numeric", month: "short" });
const ago = (sec) => {
  const d = Math.max(0, Math.floor(Date.now() / 1000) - sec);
  if (d < 3600) return `${Math.max(1, Math.floor(d / 60))}m ago`;
  if (d < 86400) return `${Math.floor(d / 3600)}h ${String(Math.floor((d % 3600) / 60)).padStart(2, "0")}m ago`;
  return `${Math.floor(d / 86400)}d ago`;
};
const terminal = (r) => `https://birdeyeterminal.com/${encodeURIComponent(r.chain || "solana")}/token/${encodeURIComponent(r.address)}`;
const changeClass = (v) => (val(v) === null || v === 0 ? "" : v > 0 ? "gain" : "loss");
const S = () => state.snapshot;
const catOf = (id) => (S()?.categories || []).find((c) => c.id === id);
const catLabel = (id) => catOf(id)?.label || id;
const hasThemes = () => Boolean(S()?.config?.has_themes);
const qSym = () => S()?.quote?.symbol || shortAddr(S()?.config?.quote || "");
const api = (view, extra = {}) => {
  const qs = new URLSearchParams({ view });
  for (const [k, v] of state.query || []) qs.set(k, v);
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
  return `api/pair?${qs}`;
};

function setStatus(text, mode = "live") {
  $("#statusText").textContent = text;
  $("#statusDot").className = `dot ${mode}`;
}
function showError(message = "") {
  $("#errorBox").textContent = message;
  $("#errorBox").classList.toggle("show", Boolean(message));
}
function showCensus(html = "") {
  $("#censusBox").innerHTML = html;
  $("#censusBox").classList.toggle("show", Boolean(html));
}
// a quote token whose census the server does not hold (never started, or its instance was shut down)
function showStart(message = "") {
  $("#startText").textContent = message;
  $("#startBox").hidden = !message;
}
// big numbers: the digits carry the weight; a "$" or "+" prefix and a K/M/B or % unit step back
function bigNum(text) {
  const m = String(text ?? "").match(/^([+\-−]?\$?)([\d.,]+)([KMB%]?)(.*)$/);
  if (!m) return esc(text);
  return `${m[1] ? `<i class="u">${esc(m[1])}</i>` : ""}${esc(m[2])}${m[3] ? `<i class="u">${esc(m[3])}</i>` : ""}${m[4].trim() ? `<i class="r">${esc(m[4].trim())}</i>` : ""}`;
}
function kpi(label, value, detail = "", cls = "", idx = 0) {
  const na = value === "N/A";
  return `<div class="kpi">${idx ? `<em class="kpi-idx">[${String(idx).padStart(2, "0")}]</em>` : ""}<strong class="${na ? "na" : cls}">${na ? "N/A" : value}</strong><span class="kpi-label">${esc(label)}</span>${detail ? `<small>${detail}</small>` : ""}</div>`;
}
/* Token logos. Birdeye's logo_uri points at IPFS, Arweave or a launcher's CDN. An IPFS logo goes to
   Filebase first, then the original gateway, Pinata and ipfs.io. Anything else is tried directly, then
   pump.fun's copy for a pump coin, then an image proxy (hotlink blocks, http on an https page);
   the initials are the final fallback. These are
   plain image loads, not API calls. The source that worked (or "none") is remembered. */
const IPFS_GATEWAYS = ["https://ipfs.filebase.io/ipfs/", "https://gateway.pinata.cloud/ipfs/", "https://ipfs.io/ipfs/"];
const logoWin = new Map();
function ipfsPath(uri) {
  if (/^ipfs:\/\//i.test(uri)) return uri.slice(7).replace(/^ipfs\//, "");
  const gw = uri.match(/^https?:\/\/[^/]+\/ipfs\/(.+)$/i);
  if (gw) return gw[1];
  const sub = uri.match(/^https?:\/\/([a-z0-9]{46,})\.ipfs\.[^/]+\/?(.*)$/i);
  return sub ? (sub[2] ? `${sub[1]}/${sub[2]}` : sub[1]) : null;
}
function logoCandidates(r) {
  const uri = String(r.logo || "").trim();
  const proxy = (u) => `https://wsrv.nl/?url=${encodeURIComponent(u)}&w=64&h=64&fit=cover`;
  const p = uri ? ipfsPath(uri) : null;
  const pump = r.address && /pump$/.test(r.address) ? `https://images.pump.fun/coin-image/${r.address}?variant=86x86` : null;
  let list = [];
  if (p) list = [IPFS_GATEWAYS[0] + p, /^https:\/\//i.test(uri) && !/^https:\/\/ipfs\.io\//i.test(uri) ? uri : null, pump, ...IPFS_GATEWAYS.slice(1).map((g) => g + p)];
  else if (/^data:image\//i.test(uri)) list = [uri, pump];
  else if (/^https:\/\//i.test(uri)) list = [uri, pump, proxy(uri)];
  else if (/^http:\/\//i.test(uri)) list = [pump, proxy(uri)];
  else list = [pump];
  const chain = r.chain || "solana";
  return [...new Set(list.filter(Boolean))];
}
function logo(r, size = "") {
  const initials = esc((r.symbol || "?").replace(/^\$/, "").slice(0, 3).toUpperCase());
  const ph = `<span class="logo ph ${size}" aria-hidden="true">${initials}</span>`;
  const key = r.address || r.logo || "";
  const won = logoWin.get(key);
  if (won === "none") return ph;
  const [first, ...rest] = won ? [won] : logoCandidates(r);
  if (!first) return ph;
  return `<img class="logo ${size}" src="${esc(first)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-key="${esc(key)}" data-next="${esc(JSON.stringify(rest))}" data-ph="${initials}">`;
}
// image events do not bubble, so listen in the capture phase
document.addEventListener("load", (e) => {
  const img = e.target;
  if (img instanceof HTMLImageElement && img.classList.contains("logo") && img.dataset.key) logoWin.set(img.dataset.key, img.currentSrc || img.src);
}, true);
document.addEventListener("error", (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.classList.contains("logo") || !img.dataset.ph) return;
  let rest = [];
  try { rest = JSON.parse(img.dataset.next || "[]"); } catch { rest = []; }
  if (rest.length) { img.dataset.next = JSON.stringify(rest.slice(1)); img.src = rest[0]; return; }
  if (img.dataset.key) logoWin.set(img.dataset.key, "none");
  const ph = document.createElement("span");
  ph.className = `${img.className} ph`;
  ph.setAttribute("aria-hidden", "true");
  ph.textContent = img.dataset.ph;
  img.replaceWith(ph);
}, true);
function coinName(r) {
  return `<span class="coin">${logo(r)}<span><b>${esc(r.symbol)}</b><small title="${esc(r.name)}">${esc(r.name || shortAddr(r.address))}</small></span></span>`;
}

/* ── identity: every title and line of copy comes from the input ── */
function renderIdentity() {
  const s = S();
  const copy = s?.config?.copy || {};
  const title = copy.title || "Pair Watch";
  const big = copy.headline || s?.quote?.name || qSym() || "…";
  document.title = `${title} · every coin paired with ${qSym() || "one token"} · Birdeye Data`;
  $("#metaDescription").setAttribute("content", `Every coin launched against ${qSym() || "one quote token"} on Solana${hasThemes() ? ", sorted into themes" : ""}, with copies, volume, market cap and holders, live from Birdeye Data.`);
  $("#navProduct").textContent = title;
  $("#heroPre").textContent = copy.headline_pre || "Every coin paired with";
  $("#heroBig").textContent = big;
  $("#footerNote").textContent = copy.disclaimer || "";
  $("#lbTitleText").textContent = hasThemes() ? "Every coin, by theme" : "Every coin";
  document.body.classList.toggle("no-themes", !hasThemes());
  $("#categories").hidden = !hasThemes();
}

/* ── hero + KPIs ── */
function renderHero() {
  const { totals: t, quote, config: c, meta: m } = S();
  const ms = c.milestone;
  const lede = `<b>${integer(t.tokens)}</b> coins have launched against ${esc(quote?.name || "the quote token")} (${esc(qSym())}) on Solana${ms && t.since_milestone !== null ? `, <b>${integer(t.since_milestone)}</b> of them since ${esc(ms.label)} (${esc(dayTime(ms.at))} UTC)` : ""}. In the last 24 hours they traded <b>${money(t.volume_24h)}</b>${t.quote_share ? `, ${pct(t.quote_share)} of the ${esc(qSym())} token's ${money(quote?.volume_24h)}` : ""}.`;
  const census = `The census is every ${esc(qSym())} market Birdeye lists (${integer(m.markets_total)} pools); a coin's volume and liquidity add up its ${esc(qSym())} pools.${c.search_keywords?.length ? ` Coins named after a theme that trade elsewhere come from Birdeye search when they hold $5K+ liquidity (${integer(t.extra)} now).` : ""}`;
  $("#heroInfo").innerHTML = `${lede}${c.copy.about ? `<br><br>${esc(c.copy.about)}` : ""}<br><br><span class="mono">${esc(c.quote)}</span><br><br>${census} ${esc(c.copy.disclaimer || "")}`;
}
/* ── ticker: the top 3 coins of every theme by 24h volume, scrolling across the top band ──
   When only volumes move, the numbers are swapped in place; when a coin takes a place in a top 3,
   the band is rebuilt and that coin carries a ▲ for five minutes. Decorative (aria-hidden). */
const TICK_UP_MS = 5 * 60 * 1000;
const tick = { ranks: null, layout: "", moved: new Map() };
function renderTicker() {
  const cats = (S().categories || []).filter((c) => c.top?.length);
  const now = Date.now();
  const ranks = Object.fromEntries(cats.map((c) => [c.id, c.top.slice(0, 3).map((r) => r.address)]));
  if (tick.ranks && tick.mode === "live" && state.mode === "live") {
    for (const [id, list] of Object.entries(ranks)) {
      const before = tick.ranks[id] || [];
      list.forEach((a, i) => { const was = before.indexOf(a); if (was === -1 || i < was) tick.moved.set(a, now); });
    }
  }
  tick.ranks = ranks;
  tick.mode = state.mode;
  for (const [a, t] of tick.moved) if (now - t > TICK_UP_MS) tick.moved.delete(a);
  const track = $("#tickerTrack");
  $(".ticker").hidden = !cats.length;
  const layout = cats.map((c) => `${c.id}:${ranks[c.id].map((a) => `${a}${tick.moved.has(a) ? "^" : ""}`).join(",")}`).join("|");
  if (layout === tick.layout && track.children.length) {
    for (const c of cats) for (const r of c.top.slice(0, 3)) {
      track.querySelectorAll(`[data-tk="${CSS.escape(r.address)}"] .tk-vol`).forEach((el) => { el.textContent = money(r.volume_24h); });
    }
    return;
  }
  tick.layout = layout;
  const html = cats.map((c) => `<span class="tk-group"><b class="tk-cat">${esc(c.label)}</b>${c.top.slice(0, 3).map((r, i) => {
    const up = tick.moved.has(r.address);
    return `<span class="tk-coin${up ? " up" : ""}" data-tk="${esc(r.address)}"><i class="tk-rank">${i + 1}</i>${logo(r, "tk-logo")}<span class="tk-sym">${esc(r.symbol)}</span><span class="tk-vol">${esc(money(r.volume_24h))}</span>${up ? '<i class="tk-up">▲</i>' : ""}</span>`;
  }).join("")}</span>`).join("");
  track.innerHTML = html + html; // two copies, so the loop wraps without a gap
  const w = track.scrollWidth / 2;
  const dur = Math.max(30, Math.round(w / 55));
  if (w && Math.abs(dur - (tick.dur || 0)) > 2) { track.style.animationDuration = `${dur}s`; tick.dur = dur; }
}
function renderKpis() {
  const { totals: t, quote, leaderboard = [], config: c } = S();
  const top = leaderboard.find((r) => r.pair === "quote") || leaderboard[0];
  const peak = t.peak_hour;
  const ms = c.milestone;
  $("#kpis").innerHTML = [
    kpi("Coins launched", bigNum(integer(t.tokens)), ms && t.since_milestone !== null ? `${integer(t.since_milestone)} since ${esc(ms.label)}` : `${integer(t.traded_24h)} traded in 24h`, "accent", 1),
    kpi("24h volume", bigNum(money(t.volume_24h)), t.quote_share ? `${pct(t.quote_share)} of ${esc(qSym())}'s ${money(quote?.volume_24h)}` : `${integer(t.traded_24h)} coins traded`, "", 2),
    kpi("This hour so far", bigNum(integer(t.launches_last_hour)), peak ? `peak ${integer(peak.launches)} in the ${utc(peak.t)} UTC hour` : "", "", 3),
    top ? kpi("Most traded coin", `<span class="kpi-coin">${logo(top)}<span>${esc(top.symbol)}</span></span>`, `${money(top.volume_24h)} 24h · MC ${money(top.mc)}`, "", 4) : kpi("Most traded coin", "N/A", "", "", 4),
    kpi(`${qSym()} on Solana`, val(quote?.price) === null ? "N/A" : bigNum(`$${quote.price >= 1 ? quote.price.toFixed(2) : quote.price.toPrecision(3)}`), quote ? `<span class="${changeClass(quote.change_24h)}">${signedPct(quote.change_24h)}</span> 24h · ${integer(quote.holders)} holders` : "Birdeye unavailable", "", 5),
  ].join("");
}

/* ── themes ── */
function renderCategories() {
  if (!hasThemes()) { $("#catGrid").innerHTML = ""; return; }
  const s = S();
  const cats = s.categories || [];
  $("#catGrid").innerHTML = cats.map((c) => `
    <button class="cat-card" type="button" data-cat="${esc(c.id)}" aria-pressed="${state.lb.cat === c.id}" aria-label="Show ${esc(c.label)} in the leaderboard">
      <div class="cat-head"><h3>${esc(c.label)}</h3><span>${integer(c.tokens)} coins</span></div>
      <div class="cat-stats">
        <div><span>24h volume</span><b>${bigNum(money(c.volume_24h))}</b></div>
        <div><span>Traded 24h</span><b>${bigNum(integer(c.traded))}</b></div>
      </div>
      <div class="cat-top">${c.top.length ? c.top.map((r) => `<div class="cat-row">${coinName(r)}<span class="num">${money(r.volume_24h)}</span></div>`).join("") : '<p class="empty">No coins yet.</p>'}</div>
      <span class="cat-foot">See all ${integer(c.tokens)} <i aria-hidden="true">↗</i></span>
    </button>`).join("");
  const order = (s.config.match_order || []).map(catLabel);
  $("#catNote").innerHTML = `A rule reads each coin's name and ticker and takes the first match, in this order: ${esc(order.join(", "))}. Everything else is <b>${esc(catLabel("other"))}</b>.<br><br>${cats.filter((c) => c.id !== "other" && c.note).map((c) => `<b>${esc(c.label)}:</b> ${esc(c.note)}`).join("<br>")}${s.config.copy.themes_note ? `<br><br>${esc(s.config.copy.themes_note)}` : ""}`;
}
function bindCategories() {
  $("#catGrid").addEventListener("click", (e) => {
    const b = e.target.closest("[data-cat]");
    if (!b) return;
    setFilter({ cat: b.dataset.cat, family: "", familyName: "", q: "" });
    $("#leaderboard").scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

/* ── clone families ── */
function renderClones() {
  const fams = S().families || [];
  const side = (label, r, lines) => (r ? `<div class="clone-side"><span class="clone-label">${label}</span>${coinName(r)}<span class="clone-num"><b>${bigNum(lines[0])}</b><small>${esc(lines[1])}</small></span></div>` : `<div class="clone-side"><span class="clone-label">${label}</span>${NA}</div>`);
  $("#cloneGrid").innerHTML = fams.length ? fams.map((f) => `
    <button class="revived-card" type="button" data-family="${esc(f.key)}" data-name="${esc(f.name)}" aria-label="List every copy of ${esc(f.name)}">
      <div class="revived-head"><span class="coin"><b>${esc(f.name)}</b></span><span class="revived-tags"><span class="copies">${integer(f.copies)} copies</span>${hasThemes() ? `<span class="tag">${esc(catLabel(f.category))}</span>` : ""}</span></div>
      <div class="clone-vs">
        ${side("First launch", f.first, f.first ? [`${money(f.first.volume_24h)} 24h`, `Launched ${dayTime(f.first.created_at)}`] : null)}
        ${side("Most traded", f.top, f.top ? [`${money(f.top.volume_24h)} 24h`, `${pct(f.top_share, 0)} of the name's volume`] : null)}
      </div>
      <div class="revived-foot"><span>${money(f.volume_24h)} across ${integer(f.traded)} traded copies</span><span class="foot-link">List all <i aria-hidden="true">↗</i></span></div>
    </button>`).join("") : '<p class="empty">No name has three or more copies yet.</p>';
  const lead = fams[0];
  if (lead) {
    const same = lead.first && lead.top && lead.first.address === lead.top.address;
    $("#cloneLede").innerHTML = `<b>${esc(lead.name)}</b> has launched ${integer(lead.copies)} times against ${esc(qSym())}. ${same ? "Its first launch is still the most traded." : `The most traded copy, ${esc(lead.top.symbol)}, holds ${pct(lead.top_share, 0)} of the name's 24h volume; the first launch is not it.`}`;
  } else {
    $("#cloneLede").textContent = "The same name launched again and again. The first launch is rarely the one that trades.";
  }
  $("#cloneNote").innerHTML = `Coins are grouped by name, with spaces, case and a trailing "coin", "token" or "official" removed, so "Frog Coin" and "FROGCOIN" count as one name whatever the ticker. <b>First launch</b> is the earliest ${esc(qSym())} pool Birdeye has for the name; <b>Most traded</b> has the most 24h volume now. Names with three or more copies, ranked by 24h volume. Click a card to list every copy.`;
}
function bindClones() {
  $("#cloneGrid").addEventListener("click", (e) => {
    const b = e.target.closest("[data-family]");
    if (!b) return;
    setFilter({ cat: "all", family: b.dataset.family, familyName: b.dataset.name, q: "" });
    $("#leaderboard").scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

/* ── leaderboard ── */
const SORT_ITEMS = [{ v: "volume", label: "Most traded" }, { v: "new", label: "Newest" }, { v: "liquidity", label: "Most liquid" }];
function segButtons(el, items, active) {
  el.innerHTML = items.map((it) => `<button type="button" data-v="${esc(it.v)}" aria-pressed="${String(it.v) === String(active)}"${it.disabled || String(it.v) === String(active) ? " disabled" : ""}${it.title ? ` title="${esc(it.title)}"` : ""}>${esc(it.label)}${it.sub ? `<small>${esc(it.sub)}</small>` : ""}</button>`).join("");
}
function statusCell(r) {
  if (r.pair !== "quote") return `<span class="tag">${esc(r.chain === "solana" ? "Other pair" : r.chain)}</span>`;
  return r.graduated ? '<span class="tag real">Graduated</span>' : '<span class="tag">Bonding curve</span>';
}
function rowHtml(r, i) {
  const lb = state.lb;
  const isNew = state.openedAt !== null && r.created_at > state.openedAt;
  const first = r.is_first ? `<span class="tag first" title="Earliest launch of a name launched ${integer(r.copies)} times">1st of ${integer(r.copies)}</span>` : "";
  const copy = !r.is_first && r.copies >= 3 ? `<span class="tag" title="One of ${integer(r.copies)} coins with this name">${integer(r.copies)} copies</span>` : "";
  return `<tr data-addr="${esc(r.address)}" class="${lb.fresh.has(r.address) ? "fresh" : ""}">
    <td class="rank-cell">${integer(lb.offset + i + 1)}</td>
    <td><span class="coin">${logo(r)}<span><span class="sym-row"><b>${esc(r.symbol)}</b>${isNew ? '<span class="tag new" title="Launched after you opened this page">New</span>' : ""}${first}${copy}</span><small title="${esc(r.name)}">${esc(r.name || "")}</small><span class="addr"><button class="ca-btn" type="button" data-copy="${esc(r.address)}" title="Copy ${esc(r.address)}">${esc(shortAddr(r.address))}</button><a class="link-pill" href="${terminal(r)}" target="_blank" rel="noreferrer" aria-label="Open ${esc(r.symbol)} on Birdeye Terminal">Birdeye ↗</a></span></span></span></td>
    <td class="col-theme"><span class="tag">${esc(catLabel(r.category))}</span></td>
    <td class="when">${r.created_at ? `<b>${esc(dayTime(r.created_at))}</b><small>${esc(ago(r.created_at))}</small>` : NA}</td>
    <td class="right"><b>${money(r.volume_24h)}</b></td>
    <td class="right">${money(r.liquidity)}</td>
    <td class="right">${money(r.mc)}</td>
    <td class="right">${integer(r.holders)}</td>
    <td class="right"><span class="${changeClass(r.change_24h)}">${signedPct(r.change_24h)}</span></td>
    <td class="status-cell">${statusCell(r)}</td>
  </tr>`;
}
function renderLeaderboard() {
  const s = S();
  const lb = state.lb;
  // the saved lists stand in only when the live server is not answering, never while a live page loads
  if (!lb.rows && state.mode !== "live") Object.assign(lb, lbSaved());
  const rows = lb.rows || [];
  const cats = s.categories || [];
  const all = cats.reduce((a, c) => a + c.tokens, 0);
  $("#lbCats").hidden = !hasThemes();
  $("#lbCats").innerHTML = hasThemes() ? [{ id: "all", label: "All", tokens: all }, ...cats].map((c) => `<button type="button" role="tab" data-cat="${esc(c.id)}" aria-selected="${lb.cat === c.id}">${esc(c.label)}<small>${integer(c.tokens)}</small></button>`).join("") : "";
  segButtons($("#lbSort"), SORT_ITEMS, lb.sort);
  const filter = lb.family ? `Name: ${lb.familyName || lb.family}` : lb.q ? `Search: ${lb.q}` : "";
  $("#lbFilter").hidden = !filter;
  $("#lbFilter").innerHTML = filter ? `${esc(filter)}<button type="button" id="lbClear" aria-label="Clear the filter">×</button>` : "";
  $("#lbSearchBtn").disabled = lb.loading || ($("#lbQuery").value.trim().toLowerCase() === lb.q && !lb.error);
  $("#lbTable").setAttribute("aria-busy", String(lb.loading));
  $("#lbTable tbody").innerHTML = rows.length ? rows.map(rowHtml).join("") : `<tr><td colspan="10" class="empty">${lb.loading ? "Loading…" : s.totals.tokens ? "No coins match." : `No coin paired with ${esc(qSym())} yet.`}</td></tr>`;
  const pager = () => {
    const end = Math.min(lb.offset + rows.length, lb.total ?? 0);
    return `<span>${integer(lb.offset + (rows.length ? 1 : 0))}–${integer(end)} of ${integer(lb.total)}${lb.live ? "" : " saved"}</span>
      <button type="button" data-page="prev" aria-label="Previous ${PAGE} coins"${lb.loading || lb.offset === 0 ? " disabled" : ""}>‹</button>
      <button type="button" data-page="next" aria-label="Next ${PAGE} coins"${lb.loading || lb.offset + PAGE >= (lb.total ?? 0) ? " disabled" : ""}>›</button>`;
  };
  $("#lbPagerTop").innerHTML = pager();
  $("#lbPager").innerHTML = pager();
  const m = s.meta;
  $("#lbStatus").innerHTML = lb.loading ? "Loading this page…"
    : lb.error ? `Could not load this page (${esc(lb.error)}). <button class="btn btn-secondary btn-sm" type="button" id="lbRetry">Try again</button>`
    : lb.live ? `${integer(lb.total)} coins${lb.cat === "all" ? "" : ` in ${esc(catLabel(lb.cat))}`}, ${PAGE} per page, built ${esc(utc(m.built_at, { hour: "2-digit", minute: "2-digit", second: "2-digit" }))} UTC.`
    : `Saved snapshot: the ${integer(s.leaderboard?.length)} most traded and the ${integer(s.recent?.length)} newest only. Every coin comes back with the live server.`;
  const added = state.openedTokens === null ? 0 : s.totals.tokens - state.openedTokens;
  $("#lbChips").innerHTML = [
    `<span class="chip chip-sm"><i class="dot ${state.mode === "live" ? "live" : "warning"}" aria-hidden="true"></i>${state.mode === "live" ? "Updated" : "Saved"} ${esc(utc(m.built_at, { hour: "2-digit", minute: "2-digit", second: "2-digit" }))} UTC · every ${m.refresh_seconds || 60} s</span>`,
    `<span class="chip chip-sm"><b>${integer(s.totals.tokens)}</b> on ${esc(qSym())}${s.totals.extra ? ` · <b>${integer(s.totals.extra)}</b> paired elsewhere` : ""}${added > 0 ? ` · <b>+${integer(added)}</b> since you opened` : ""}</span>`,
    `<span class="chip chip-sm"><b>${integer(s.totals.traded_24h)}</b> traded in 24h</span>`,
    `<span class="chip chip-sm"><b>${integer(s.totals.graduated)}</b> graduated</span>`,
  ].join("");
  $("#lbNote").innerHTML = `Every coin in the census, ${PAGE} per page. <b>Most traded</b> ranks by 24h volume summed over a coin's ${esc(qSym())} pools; <b>Newest</b> puts the latest launch first; <b>Most liquid</b> ranks by pool liquidity. Each refresh (every ${m.refresh_seconds || 60} s) re-reads the 500 busiest of Birdeye's ${integer(m.markets_total)} ${esc(qSym())} markets plus 500 more in rotation, so a new coin joins once it trades enough to rank${m.full_scan_at ? `; every market was read in full at ${esc(dayTime(m.full_scan_at))} UTC` : ""}.<br><br>Market cap, holders and 24h change come from Birdeye for the rows on screen. <b>Graduated</b> means the coin left the bonding curve for an AMM pool. <b>1st of N</b> marks the earliest launch of a name launched N times. <b>New</b> = launched after you opened the page.`;
}
function lbSaved() {
  const s = S();
  const lb = state.lb;
  let list = lb.sort === "new" ? (s.recent || []) : [...(s.leaderboard || [])];
  if (lb.sort === "liquidity") list.sort((a, b) => b.liquidity - a.liquidity);
  if (lb.cat !== "all") list = list.filter((r) => r.category === lb.cat);
  if (lb.family) list = list.filter((r) => r.family === lb.family);
  if (lb.q) list = list.filter((r) => r.address.toLowerCase() === lb.q || r.symbol.toLowerCase().includes(lb.q) || (r.name || "").toLowerCase().includes(lb.q));
  const offset = Math.min(lb.offset, Math.max(0, Math.floor((list.length - 1) / PAGE) * PAGE));
  return { rows: list.slice(offset, offset + PAGE), total: list.length, offset, live: false };
}
async function loadLeaderboard() {
  const lb = state.lb;
  const view = `${lb.cat}:${lb.sort}:${lb.q}:${lb.family}:${lb.offset}`;
  const key = `${state.mode}:${view}:${S().meta.built_at}`;
  if (lb.key === key && lb.rows && !lb.error) return renderLeaderboard(); // this page of this build is on screen
  const before = lb.view === view ? new Set((lb.rows || []).map((r) => r.address)) : null;
  const mark = (rows) => { lb.fresh = before ? new Set(rows.filter((r) => !before.has(r.address)).map((r) => r.address)) : new Set(); lb.view = view; };
  if (state.mode !== "live") {
    Object.assign(lb, lbSaved(), { key, error: null, loading: false });
    mark(lb.rows);
    renderLeaderboard();
    lb.fresh = new Set();
    return;
  }
  const req = ++lb.req;
  lb.loading = true; lb.error = null;
  renderLeaderboard();
  try {
    const res = await fetch(api("leaderboard", { cat: lb.cat, sort: lb.sort, offset: lb.offset, limit: PAGE, q: lb.q, family: lb.family }), { cache: "no-store" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !Array.isArray(body.rows)) throw new Error(body.error || `HTTP ${res.status}`);
    if (req !== lb.req) return; // the reader moved to another page meanwhile
    Object.assign(lb, { rows: body.rows, total: body.total, offset: body.offset, live: true, key, loading: false, error: null });
    mark(body.rows);
  } catch (err) {
    if (req !== lb.req) return;
    lb.loading = false; lb.error = err.message;
  }
  renderLeaderboard();
  lb.fresh = new Set(); // the highlight plays once
}
function setFilter(patch) {
  const lb = state.lb;
  const next = { ...lb, ...patch, offset: 0 };
  if (next.cat === lb.cat && next.sort === lb.sort && next.q === lb.q && next.family === lb.family && lb.offset === 0 && lb.rows && !lb.error) return; // already on screen
  Object.assign(lb, patch, { offset: 0, rows: null, key: null, fresh: new Set() });
  if (patch.q !== undefined) $("#lbQuery").value = patch.q;
  document.querySelectorAll("#catGrid [data-cat]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.cat === lb.cat)));
  loadLeaderboard();
}
function bindLeaderboard() {
  $("#lbCats").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-cat]");
    if (b && b.dataset.cat !== state.lb.cat) setFilter({ cat: b.dataset.cat });
  });
  $("#lbSort").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-v]");
    if (b && !b.disabled && b.dataset.v !== state.lb.sort) setFilter({ sort: b.dataset.v });
  });
  $("#lbSearch").addEventListener("submit", (e) => {
    e.preventDefault();
    const q = $("#lbQuery").value.trim().toLowerCase();
    if (q === state.lb.q && !state.lb.error) return;
    setFilter({ q, family: "", familyName: "" });
  });
  $("#lbQuery").addEventListener("input", () => {
    $("#lbSearchBtn").disabled = state.lb.loading || ($("#lbQuery").value.trim().toLowerCase() === state.lb.q && !state.lb.error);
  });
  $("#lbFilter").addEventListener("click", (e) => { if (e.target.id === "lbClear") setFilter({ q: "", family: "", familyName: "" }); });
  const page = (e) => {
    const b = e.target.closest("button[data-page]");
    if (!b || b.disabled) return;
    state.lb.offset = Math.max(0, state.lb.offset + (b.dataset.page === "next" ? PAGE : -PAGE));
    state.lb.key = null;
    loadLeaderboard();
    if (e.currentTarget.id === "lbPager") $("#leaderboard").scrollIntoView({ block: "start" });
  };
  $("#lbPagerTop").addEventListener("click", page);
  $("#lbPager").addEventListener("click", page);
  $("#lbStatus").addEventListener("click", (e) => { if (e.target.id === "lbRetry") { state.lb.key = null; loadLeaderboard(); } });
}

/* ── moves since a baseline, split by base asset (inputs with baselines only) ── */
function moveKey() {
  const list = state.moves.data?.baselines || S()?.config?.baselines || [];
  const ready = list.filter((b) => b.ready);
  if (state.moves.pick && ready.some((b) => b.id === state.moves.pick)) return state.moves.pick;
  return ready.at(-1)?.id || null; // the latest baseline that has passed, as in the original
}
function renderMoves() {
  const s = S();
  const baselines = s?.config?.baselines || [];
  $("#moves").hidden = !baselines.length;
  if (!baselines.length) return;
  const mv = state.moves;
  const d = mv.data;
  const k = moveKey();
  const b = (d?.baselines || baselines).find((x) => x.id === k);
  const sym = esc(qSym());
  segButtons($("#moveSeg"), (d?.baselines || baselines).map((x) => ({ v: x.id, label: x.label, disabled: !x.ready, title: x.ready ? x.short : `Available after ${x.short}` })), k);
  $("#moveHead").textContent = b ? b.label : "Move";
  $("#moveQuoteHead").textContent = `From ${qSym()}`;
  $("#movesTitleText").textContent = "Moves, split by base asset";
  const qm = k ? d?.quote?.moves?.[k] : null;
  $("#moveStatus").innerHTML = mv.loading ? "Reading baseline prices…" : mv.error ? `Could not load the moves (${esc(mv.error)}). <button class="btn btn-secondary btn-sm" type="button" id="moveRetry">Try again</button>` : b ? `From ${esc(b.short)} · ${sym} ${signedFrac(qm)}` : "No baseline has passed yet.";
  const rows = d?.rows || [];
  $("#moveTable tbody").innerHTML = rows.length ? rows.map((c) => {
    const m = k ? c.moves?.[k] : null;
    return `<tr>
      <td class="rank-cell">${c.rank}</td>
      <td>${coinName(c)}</td>
      <td class="when">${c.created_at ? `<b>${esc(dayTime(c.created_at))}</b><small>${esc(ago(c.created_at))}</small>` : NA}</td>
      <td class="right"><b>${money(c.volume_24h)}</b></td>
      <td class="right">${money(c.mc)}</td>
      <td class="right"><b class="${changeClass(m?.usd)}">${m ? signedFrac(m.usd) : NA}</b>${m?.since_launch ? '<small class="sub">since launch</small>' : ""}</td>
      <td class="right">${m && m.quote !== null ? signedFrac(m.quote) : NA}</td>
      <td class="right">${m && m.coin !== null ? signedFrac(m.coin) : NA}</td>
    </tr>`;
  }).join("") : `<tr><td colspan="8" class="empty">${mv.loading ? "Loading…" : state.mode === "live" ? `No coin paired with ${sym} traded in the last 24h.` : "Moves need the live server."}</td></tr>`;
  const beat = k ? rows.filter((c) => c.moves?.[k]?.coin > 0).length : 0;
  const split = k ? rows.filter((c) => c.moves?.[k]?.coin !== null && c.moves?.[k]?.coin !== undefined).length : 0;
  $("#moveChips").innerHTML = [rows.length ? `<span class="chip chip-sm">the <b>${integer(rows.length)}</b> most traded, by 24h volume</span>` : "", k && split ? `<span class="chip chip-sm"><b>${integer(beat)}</b> of ${integer(split)} beat ${sym}</span>` : ""].join("");
  $("#movesNote").innerHTML = `The coins with the most 24h volume across their ${sym} markets. A coin priced in ${sym} moves twice: <b>its USD move = (1 + ${sym}'s move) × (1 + its move against ${sym}) − 1</b>. <b>From ${sym}</b> is the quote token's own move since the baseline; <b>From the coin</b> is what is left, the part the coin earned on its own. A coin launched after the baseline is measured from its first trade and gets no split.<br><br>Baselines are the last traded price before each moment, from Birdeye 15-minute candles (4-hour candles for a coin that did not trade in the day before). A Scaled UI quote token's candles are divided by its multiplier. Baselines are fixed; the current price refreshes with the page.`;
}
async function loadMoves() {
  const s = S();
  if (!s?.config?.baselines?.length || state.mode !== "live") { renderMoves(); return; }
  const mv = state.moves;
  // once per build, and while the census is still being read, once per refresh window
  const key = s.meta.census.complete ? s.meta.built_at : Math.floor(s.meta.built_at / (s.meta.refresh_seconds || 60));
  if (mv.loading || (mv.key === key && mv.data && !mv.error)) { renderMoves(); return; }
  mv.loading = true; mv.error = null;
  renderMoves();
  try {
    const res = await fetch(api("moves"), { cache: "no-store" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !Array.isArray(body.rows)) throw new Error(body.error || `HTTP ${res.status}`);
    mv.data = body; mv.key = key;
  } catch (err) {
    mv.error = err.message;
  }
  mv.loading = false;
  renderMoves();
}
function bindMoves() {
  $("#moveSeg").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-v]");
    if (!b || b.disabled) return;
    state.moves.pick = b.dataset.v;
    renderMoves();
  });
  $("#moveStatus").addEventListener("click", (e) => { if (e.target.id === "moveRetry") { state.moves.key = null; loadMoves(); } });
}

/* ── launches chart ── */
const SVG = "http://www.w3.org/2000/svg";
function node(tag, attrs = {}, parent) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (parent) parent.appendChild(el);
  return el;
}
function chartPoints() {
  const s = S();
  return state.range === "days" ? (s.days || []).map((p) => ({ ...p, step: 86400 })) : (s.timeline || []).map((p) => ({ ...p, step: 3600 }));
}
function renderRange() {
  segButtons($("#rangeSeg"), [{ v: "hours", label: "Last 72 hours" }, { v: "days", label: `Since ${dayOnly(S().config.since)}` }], state.range);
}
function renderChart() {
  const pts = chartPoints();
  const box = $("#chart");
  box.textContent = "";
  const sym = qSym();
  $("#launchTitleText").textContent = state.range === "days" ? `New ${sym} coins per day` : `New ${sym} coins per hour`;
  box.setAttribute("aria-label", `New ${sym}-paired coins per ${state.range === "days" ? "day" : "hour"}`);
  if (pts.length < 2) { box.innerHTML = `<p class="note">${NA} Not enough data yet.</p>`; return; }
  const W = Math.max(320, box.clientWidth || 900);
  const H = W < 600 ? 240 : 300;
  const m = { top: 34, right: 16, bottom: 28, left: 44 };
  const pw = W - m.left - m.right;
  const ph = H - m.top - m.bottom;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t + pts[0].step;
  const maxV = Math.max(1, ...pts.map((p) => p.launches));
  const niceStep = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000].find((s) => maxV / s <= 5) || 10000;
  const top = Math.ceil((maxV * 1.08) / niceStep) * niceStep;
  const x = (t) => m.left + ((t - t0) / (t1 - t0)) * pw;
  const y = (v) => m.top + ph - (v / top) * ph;
  const svg = node("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: "chart-svg", tabindex: 0, "aria-label": `New ${sym}-paired coins per ${state.range === "days" ? "day" : "hour"}. Use the arrow keys to read each bar.` }, box);
  for (let v = 0; v <= top; v += niceStep) {
    node("line", { x1: m.left, x2: W - m.right, y1: y(v), y2: y(v), class: "grid" }, svg);
    node("text", { x: m.left - 8, y: y(v) + 4, class: "tick", "text-anchor": "end" }, svg).textContent = integer(v);
  }
  const bw = Math.max(1, (pw / pts.length) * 0.78);
  const bars = pts.map((p) => node("rect", { x: x(p.t) + (pw / pts.length - bw) / 2, y: y(p.launches), width: bw, height: Math.max(0, y(0) - y(p.launches)), class: "bar", rx: 1 }, svg));
  // time ticks: every 12 h, or every 2 weeks (every 2 days for a short daily range)
  const span = (t1 - t0) / 86400;
  const tickStep = state.range === "days" ? (span <= 21 ? 2 : 14) * 86400 : 12 * 3600;
  for (let t = Math.ceil(t0 / tickStep) * tickStep; t < t1; t += tickStep) {
    node("line", { x1: x(t), x2: x(t), y1: m.top + ph, y2: m.top + ph + 4, class: "axis" }, svg);
    node("text", { x: x(t), y: H - 8, class: "tick", "text-anchor": "middle" }, svg).textContent = state.range === "days" ? dayOnly(t) : utc(t, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).replace(",", "");
  }
  // event markers from the input: each one on the scale it belongs to
  let lane = 0;
  for (const ev of S().config.events || []) {
    if (ev.scale !== "both" && ev.scale !== state.range) continue;
    if (ev.at < t0 || ev.at > t1) continue;
    node("line", { x1: x(ev.at), x2: x(ev.at), y1: m.top - 4 + lane * 12, y2: m.top + ph, class: "event" }, svg);
    const right = x(ev.at) > W - 140;
    node("text", { x: x(ev.at) + (right ? -4 : 4), y: m.top - 8 + lane * 12, class: "event-label", "text-anchor": right ? "end" : "start" }, svg).textContent = ev.label;
    lane = (lane + 1) % 2;
  }
  const hit = node("rect", { x: m.left, y: m.top, width: pw, height: ph, class: "hit" }, svg);
  const nearest = (px) => Math.min(pts.length - 1, Math.max(0, Math.floor(((px - m.left) / pw) * pts.length)));
  hit.addEventListener("pointermove", (e) => { const r = svg.getBoundingClientRect(); showTip(nearest(((e.clientX - r.left) / r.width) * W)); });
  svg.addEventListener("pointerleave", hideTip);
  svg.addEventListener("keydown", (e) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const cur = state.hover ?? pts.length - 1;
    showTip(e.key === "Home" ? 0 : e.key === "End" ? pts.length - 1 : Math.min(pts.length - 1, Math.max(0, cur + (e.key === "ArrowRight" ? 1 : -1))));
  });
  svg.addEventListener("focus", () => showTip(state.hover ?? pts.length - 1));
  svg.addEventListener("blur", hideTip);
  function showTip(i) {
    state.hover = i;
    bars.forEach((b, k) => b.classList.toggle("on", k === i));
    const p = pts[i];
    const tip = $("#tooltip");
    const when = p.step === 86400 ? dayOnly(p.t) : `${utc(p.t, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}–${utc(p.t + 3600)}`;
    tip.innerHTML = `<div class="tip-head">${esc(when)} UTC</div>
      <div class="tip-row"><i class="key key-dep" aria-hidden="true"></i><b>${integer(p.launches)}</b><span>new coins</span></div>
      ${p.top ? `<div class="tip-row tip-total"><span>Most traded: <b>${esc(p.top.symbol)}</b> ${money(p.top.volume_24h)}</span></div>` : ""}`;
    const px = x(p.t);
    tip.style.left = `${Math.min(Math.max(8, px - 110), W - 228)}px`;
    tip.classList.add("show");
  }
  function hideTip() {
    $("#tooltip").classList.remove("show");
    bars.forEach((b) => b.classList.remove("on"));
  }
}
function renderBins() {
  const pts = chartPoints();
  const fmt = (p) => (p.step === 86400 ? dayOnly(p.t) : utc(p.t, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }));
  $("#binTable tbody").innerHTML = [...pts].reverse().filter((p) => p.launches).map((p) => `<tr>
    <td class="mono">${esc(fmt(p))}</td><td class="right"><b>${integer(p.launches)}</b></td><td>${p.top ? `${esc(p.top.symbol)} · ${money(p.top.volume_24h)}` : NA}</td>
  </tr>`).join("");
  const { totals: t, config: c } = S();
  const sym = esc(qSym());
  const ms = c.milestone;
  $("#launchNote").innerHTML = `New coins per ${state.range === "days" ? "day" : "hour"}, by the time of the coin's first ${sym} pool on Birdeye.${ms && t.before_milestone_daily !== null ? ` In the week before ${esc(ms.label)} about ${integer(t.before_milestone_daily)} ${sym} coins launched a day.` : ""} ${t.peak_hour ? `The busiest hour in the last 72 h was ${esc(dayTime(t.peak_hour.t))} UTC with ${integer(t.peak_hour.launches)}.` : ""}<br><br>${(c.events || []).length ? "Dashed lines mark the dates set for this board. " : ""}Counts cover coins Birdeye lists a ${sym} pool for; hover or use the arrow keys to read each bar.`;
}
function bindRange() {
  $("#rangeSeg").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-v]");
    if (!b || b.disabled || b.dataset.v === state.range) return;
    state.range = b.dataset.v;
    state.hover = null;
    renderRange(); renderChart(); renderBins();
  });
}

function renderCensus() {
  const s = S();
  const c = s.meta.census || {};
  const sym = esc(qSym());
  const cap = c.capped ? ` Birdeye lists ${integer(s.meta.markets_total)} markets for this token; a census reads at most the ${integer(c.max_pages * 20)} busiest (${integer(c.max_pages)} pages), so quieter markets past that are left out.` : ` Birdeye lists ${integer(s.meta.markets_total)} markets for this token.`;
  const memory = state.input?.presetId ? "" : " The census runs in the server's memory: on a serverless deploy it continues only while the server instance stays warm and this tab is open; if the instance is shut down, this page asks you to start it again.";
  if (state.mode === "live" && c.complete === false && c.markets_complete === false && !c.pages_total) {
    showCensus(`<b>Still building: starting the census of every ${sym} market.</b> The first pages take a few seconds; the numbers below fill in as markets are read, busiest first. The page refreshes by itself.${memory}`);
  } else if (state.mode === "live" && c.complete === false && c.markets_complete === false) {
    const share = c.pages_total ? Math.round((c.pages_read / c.pages_total) * 100) : 0;
    showCensus(`<b>Still building: ${integer(c.pages_read)} of ${integer(c.pages_total)} market pages read (${share}%).</b> The numbers below are partial and grow until the census is complete.${cap} Each refresh reads up to ${integer(c.scan_pages_per_build)} more pages (about ${integer(c.scan_seconds_per_build)} s of reading), busiest first. The page refreshes by itself.${memory}`);
  } else if (state.mode === "live" && c.complete === false) {
    showCensus(`<b>Still building: every ${sym} market is read; reading coin names, ${integer(c.names_pending)} of ${integer(c.tokens_known)} left.</b> Themes and copies are sorted by name, so their counts move until every name is in. The page refreshes by itself.${memory}`);
  } else if (state.mode === "live" && c.capped) {
    showCensus(`<b>Census complete up to its cap.</b>${cap}`);
  } else if (c.complete && !s.totals.tokens && !s.totals.extra) {
    showCensus(`<b>Birdeye lists no coin paired with ${sym} on Solana.</b> Check the address: it should be the token that coins are priced in (the quote side of their pools), not one of the coins.`);
  } else showCensus("");
}

function renderAll() {
  renderIdentity();
  renderCensus();
  renderHero();
  renderTicker();
  renderKpis();
  renderCategories();
  renderClones();
  renderLeaderboard();
  renderMoves();
  renderRange();
  renderChart();
  renderBins();
}

/* ── data loading + polling ── */
class HttpError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}
// start = true: the POST that starts a new quote token's census (only from the Watch or Start button)
async function fetchLive({ start = false } = {}) {
  const res = start
    ? await fetch("api/pair?view=snapshot", { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(Object.fromEntries(state.query)) })
    : await fetch(api("snapshot"), { cache: "no-store" });
  const body = await res.json().catch(() => ({}));
  if (res.status === 409 && body.needs_start) throw Object.assign(new HttpError(body.error, 409), { needsStart: true });
  if (!res.ok) throw new HttpError(body.error || `HTTP ${res.status}`, res.status);
  if (!body.totals || !Array.isArray(body.leaderboard)) throw new HttpError("The live payload was malformed.", 502);
  return body;
}
async function fetchSaved() {
  if (!state.input?.presetId) return null;
  const res = await fetch(`api/pair?view=saved&preset=${encodeURIComponent(state.input.presetId)}`, { cache: "no-store" }).catch(() => null);
  if (!res?.ok) return null;
  const data = await res.json().catch(() => null);
  return data?.totals ? data : null;
}
async function refresh({ start = false } = {}) {
  clearTimeout(state.pollTimer);
  state.pollTimer = null;
  // polling stops while the tab is hidden and resumes when it is visible again (visibilitychange below)
  if (!start && document.hidden) { state.paused = true; tickStatus(); return; }
  state.paused = false;
  if (start) { state.starting = true; showStart(""); setStatus("Starting the census", "loading"); }
  else if (!state.snapshot) setStatus("Loading", "loading");
  let wait = 60;
  try {
    const data = await fetchLive({ start });
    const refused = data.meta?.birdeye_refusing_since;
    // nothing read and Birdeye refusing every call: the saved snapshot says more than an empty "still building"
    const saved = refused && !data.totals.tokens ? await fetchSaved() : null;
    state.snapshot = saved || data;
    state.mode = saved ? "saved" : "live";
    state.failures = 0;
    showStart("");
    // the first live read is the baseline for the "New" tags and the "+N since you opened" chip
    if (!saved && state.openedAt === null) { state.openedAt = data.meta.built_at; state.openedTokens = data.totals.tokens; }
    showError(refused
      ? `Birdeye is rate limiting: every call has been refused since ${new Date(refused).toLocaleTimeString()}. ${saved ? "Showing the saved snapshot." : data.totals.tokens ? "Showing what was read before that." : "Nothing could be read yet."} The page keeps asking.`
      : data.meta?.stale ? `The last live refresh failed${data.meta.stale_reason ? ` (${data.meta.stale_reason})` : ""}; showing the most recent successful read.` : state.input.error || "");
    renderAll();
    loadLeaderboard();
    loadMoves();
    // while the census is being read (or a build is still running), ask again right away; then once per refresh window
    wait = refused ? 30 : data.meta.census?.complete === false || data.meta.building ? 2 : (data.meta.refresh_seconds || 60);
  } catch (e) {
    state.failures++;
    state.starting = false;
    if (e.needsStart) {
      // the server holds no census of this quote token: a URL alone never starts one
      showError("");
      showStart(state.snapshot
        ? "The server no longer holds this census: its instance was shut down or restarted, which drops a census in progress. The numbers below are the last ones read. Start it again to keep reading."
        : "This quote token's census has not started on the server yet, or the server instance that held it was shut down. Start it to read every market quoted in the token, busiest first (at most 50,000 markets).");
      if (!state.snapshot) renderEmpty("Not started: press Start the census.");
      setStatus("Not started", "warning");
      state.nextAt = null;
      return;
    }
    if (start && e.status === 429 && !state.snapshot) {
      // the visitor's limit on new censuses: say so, nothing to poll
      showError(e.message);
      renderEmpty(e.message);
      setStatus("Limit reached", "warning");
      state.nextAt = null;
      return;
    }
    if (e.status === 400) {
      // the input itself is wrong: say so, keep the form usable, do not poll
      showError(e.message);
      $("#formError").textContent = e.message;
      setStatus("Input error", "warning");
      return;
    }
    const saved = state.snapshot ? null : await fetchSaved();
    if (saved) {
      state.snapshot = saved;
      state.mode = "saved";
      renderAll();
      loadLeaderboard();
    }
    showError(`${e.status === 503 ? "The server has no Birdeye key" : e.status === 429 ? "Birdeye is rate limiting" : "Live data is unavailable"}: ${e.message}${state.snapshot ? (state.mode === "saved" ? " Showing the saved snapshot." : " Showing the last read.") : ""}`);
    if (!state.snapshot) renderEmpty(e.message);
    wait = Math.min(300, 30 * state.failures);
  }
  state.starting = false;
  state.nextAt = Date.now() + wait * 1000;
  state.pollTimer = setTimeout(refresh, wait * 1000);
  tickStatus();
}
// before the first build answers: title, headline and sections from the input alone
function renderPending() {
  const preset = state.input.preset;
  const params = new URLSearchParams(window.location.search);
  const themes = preset ? preset.inputs.themes.length > 0 : Boolean(params.get("themes"));
  const title = preset?.copy?.title || params.get("title") || "Pair Watch";
  $("#navProduct").textContent = title;
  document.title = `${title} · Birdeye Data`;
  $("#heroPre").textContent = preset?.copy?.headline_pre || "Every coin paired with";
  $("#heroBig").textContent = preset?.copy?.headline || shortAddr(params.get("quote") || "");
  $("#categories").hidden = !themes;
  document.body.classList.toggle("no-themes", !themes);
  $("#moves").hidden = !(preset ? preset.inputs.baselines?.length : params.get("baselines"));
  $(".ticker").hidden = true;
  const wait = "Still building: reading the quote token's markets on Birdeye. The first numbers come within about 25 seconds and fill in as the census is read.";
  $("#kpis").innerHTML = kpi("Coins launched", "N/A", esc(wait), "", 1);
  $("#lbTable tbody").innerHTML = `<tr><td colspan="10" class="empty">Loading…</td></tr>`;
  $("#chart").innerHTML = `<p class="note">Loading…</p>`;
}
// never a blank page: before any data, the sections say why they are empty
function renderEmpty(message) {
  $("#heroBig").textContent = state.input?.preset?.copy?.headline || "Pair Watch";
  $("#kpis").innerHTML = kpi("Coins launched", "N/A", esc(message), "", 1);
  $("#lbTable tbody").innerHTML = `<tr><td colspan="10" class="empty">${esc(message)}</td></tr>`;
  $("#chart").innerHTML = `<p class="note">${NA} ${esc(message)}</p>`;
  $(".ticker").hidden = true;
  $("#categories").hidden = true;
  $("#moves").hidden = true;
}
function tickStatus() {
  if (state.paused) { setStatus("Paused · this tab is hidden", "warning"); return; }
  if (!state.nextAt) return;
  const left = Math.max(0, Math.round((state.nextAt - Date.now()) / 1000));
  const c = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  const census = S()?.meta?.census;
  if (state.mode === "live" && census && census.complete === false) {
    setStatus(census.markets_complete === false ? `Still building · markets ${census.pages_total ? Math.round((census.pages_read / census.pages_total) * 100) : 0}%` : `Still building · ${integer(census.names_pending)} names left`, "loading");
  }
  else if (state.mode === "live") setStatus(`Live · next refresh ${c}`, S().meta?.stale ? "warning" : "live");
  else if (state.mode === "saved") setStatus(`Saved snapshot · retry ${c}`, "warning");
  else setStatus(`Unavailable · retry ${c}`, "warning");
}

/* ── input form: a preset, or any quote token ── */
const START_FLAG = "pair-watch:start";
const sortedQuery = (params) => new URLSearchParams([...new URLSearchParams(params)].sort(([a], [b]) => a.localeCompare(b))).toString();
// true once, right after the Watch button sent this tab here with this input
function takeStartFlag(query) {
  try {
    const flag = sessionStorage.getItem(START_FLAG);
    sessionStorage.removeItem(START_FLAG);
    return Boolean(flag) && flag === sortedQuery(query);
  } catch { return false; }
}
function renderForm() {
  const { presets, presetId } = state.input;
  const select = $("#presetSelect");
  select.innerHTML = presets.map((p) => `<option value="${esc(p.id)}"${p.id === presetId ? " selected" : ""}>${esc(p.label)}</option>`).join("") + `<option value="custom"${presetId ? "" : " selected"}>Any quote token…</option>`;
  $("#customFields").hidden = Boolean(presetId);
  $("#capHint").hidden = Boolean(presetId);
  const params = new URLSearchParams(window.location.search);
  $("#quoteInput").value = params.get("quote") || "";
  $("#themesInput").value = params.get("themes") || "";
  $("#searchInput").value = params.get("search") || "";
}
function bindForm() {
  $("#presetSelect").addEventListener("change", (e) => {
    const id = e.target.value;
    $("#formError").textContent = "";
    if (id === "custom") { $("#customFields").hidden = false; $("#capHint").hidden = false; $("#quoteInput").focus(); return; }
    window.location.search = `?preset=${encodeURIComponent(id)}`;
  });
  $("#inputForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const id = $("#presetSelect").value;
    if (id !== "custom") { window.location.search = `?preset=${encodeURIComponent(id)}`; return; }
    try {
      const params = Inputs.validateCustom({ quote: $("#quoteInput").value, themes: $("#themesInput").value, search: $("#searchInput").value, movesFrom: $("#movesInput").value });
      // the URL keeps the input; the census itself starts with a POST once the page has loaded it, only
      // because this button asked (a one-time flag in this tab), never from the URL alone
      try { sessionStorage.setItem(START_FLAG, sortedQuery(params)); } catch { /* the page offers a Start button instead */ }
      window.location.search = `?${params}`;
    } catch (err) {
      $("#formError").textContent = err.message;
    }
  });
}

/* ── (i) info popovers: one open at a time, Escape or a click outside closes ── */
let openInfo = null;
function placeInfo({ btn, pop }) {
  const r = btn.getBoundingClientRect();
  const vw = document.documentElement.clientWidth;
  const w = pop.offsetWidth, h = pop.offsetHeight;
  const left = Math.min(Math.max(16, r.left + r.width / 2 - w / 2), vw - 16 - w);
  let top = r.bottom + 8;
  if (top + h > innerHeight - 16 && r.top - 8 - h > 16) top = r.top - 8 - h;
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}
function closeInfo(focus = false) {
  if (!openInfo) return;
  openInfo.pop.hidden = true;
  openInfo.btn.setAttribute("aria-expanded", "false");
  if (focus) openInfo.btn.focus();
  openInfo = null;
}
document.addEventListener("click", (e) => {
  const btn = e.target.closest("button.info");
  if (btn) {
    const same = openInfo?.btn === btn;
    closeInfo();
    const pop = document.getElementById(btn.getAttribute("aria-controls"));
    if (!same && pop) {
      pop.hidden = false;
      btn.setAttribute("aria-expanded", "true");
      openInfo = { btn, pop };
      placeInfo(openInfo);
    }
    return;
  }
  if (openInfo && !e.target.closest(".info-pop")) closeInfo();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeInfo(true); });
window.addEventListener("scroll", () => openInfo && placeInfo(openInfo), { passive: true });
window.addEventListener("resize", () => openInfo && placeInfo(openInfo));

/* ── misc controls ── */
async function copyText(text, onDone) {
  try { await navigator.clipboard.writeText(text); onDone(true); } catch { onDone(false); }
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-copy]");
  if (!b) return;
  const text = b.textContent;
  copyText(b.dataset.copy, (ok) => { b.textContent = ok ? "copied" : "failed"; setTimeout(() => { b.textContent = text; }, 1400); });
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden || state.starting) return;
  if (state.paused || (state.nextAt && Date.now() > state.nextAt)) refresh();
});
$("#startBtn").addEventListener("click", () => { if (!state.starting && state.query) refresh({ start: true }); });
let resizeTimer = null;
window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => state.snapshot && renderChart(), 150); });

async function init() {
  bindCategories();
  bindClones();
  bindLeaderboard();
  bindMoves();
  bindRange();
  bindForm();
  setInterval(tickStatus, 1000);
  try {
    state.input = await Inputs.resolve();
  } catch (e) {
    showError(`Could not load the presets (${e.message}). Serve this folder with npm run dev.`);
    renderEmpty("The presets did not load.");
    setStatus("Error", "warning");
    return;
  }
  renderForm();
  if (!state.input.query) {
    // a bad address in the URL: say so, before any API call
    showError(state.input.error);
    $("#formError").textContent = state.input.error;
    renderEmpty(state.input.error);
    setStatus("Input error", "warning");
    return;
  }
  if (state.input.error) showError(state.input.error);
  state.query = state.input.query;
  renderPending();
  refresh({ start: !state.input.presetId && takeStartFlag(state.query) });
}
init();
