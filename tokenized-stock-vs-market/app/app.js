"use strict";
// Tokenized Stock vs Market: a stock token against the same stock's other tokens on Birdeye (or an optional
// Hyperliquid stock perp), live from /api/compare and /api/timeline.
// The charts are the engine's hand-drawn SVG (an earlier Birdeye Data tool), generalised to any window;
// inputs come from inputs.js.

const ON = "#1baf7a", OFF = "#3987e5", OTHERS = "#d95926", BAR = "#61D38A", CUM = "#BBC5CA";
const CHAIN_NAMES = { robinhood: "Robinhood Chain", solana: "Solana", ethereum: "Ethereum", arbitrum: "Arbitrum", base: "Base", bsc: "BNB Chain" };
const NS = "http://www.w3.org/2000/svg";
const state = { config: null, data: null, rows: [], timeline: null, loading: false, timelineJob: false, timelineNote: "" };

/* ── formatting ── */
const $ = (s) => document.querySelector(s);
const esc = (v = "") => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const chainName = (c) => CHAIN_NAMES[c] || c;
const usd = (v) => {
  if (v == null || !Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  return `$${a >= 1 ? v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v.toPrecision(4)}`;
};
const money = (v) => {
  const a = Math.abs(v || 0);
  if (a >= 1e9) return `$${(v / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `$${(v / 1e3).toFixed(a >= 1e4 ? 0 : 1)}K`;
  return `$${Math.round(v || 0)}`;
};
const signed = (v, d = 2) => (v == null ? "—" : `${v < 0 ? "−" : v > 0 ? "+" : ""}${Math.abs(v).toFixed(d)}%`);
const dur = (min) => {
  if (min == null) return "—";
  const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
  return d ? `${d}d ${h}h` : `${h}h ${String(m).padStart(2, "0")}m`;
};
const ET_FMT = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", year: "numeric" });
const etParts = (t) => Object.fromEntries(ET_FMT.formatToParts(new Date(t * 1000)).map((p) => [p.type, p.value]));
const clock = (t, { day = true } = {}) => {
  const p = etParts(t);
  return `${day ? `${p.weekday} ${p.day} ${p.month} ` : ""}${p.hour}:${p.minute}${p.dayPeriod.toLowerCase()}`;
};
const dayLabel = (t) => { const p = etParts(t); return `${p.weekday} ${p.day} ${p.month}`; };
const dayKey = (t) => { const p = etParts(t); return `${p.year}-${p.month}-${p.day}`; };
const shortAddr = (a = "") => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

function setStatus(text, mode = "live") {
  $("#statusText").textContent = text;
  $("#statusDot").className = `dot ${mode}`;
}
function showError(message = "") {
  $("#errorBox").textContent = message;
  $("#errorBox").classList.toggle("show", Boolean(message));
}

/* ── svg helpers (engine) ── */
const el = (tag, attrs = {}, parent) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
};
const text = (parent, x, y, str, cls, anchor = "start") => { const n = el("text", { x, y, class: cls, "text-anchor": anchor }, parent); n.textContent = str; return n; };
const pathOf = (pts, X, Y) => {
  let d = "", pen = false;
  for (const p of pts) {
    if (!p) { pen = false; continue; }
    d += `${pen ? "L" : "M"}${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`;
    pen = true;
  }
  return d;
};
const nearest = (arr, t) => { let lo = 0, hi = arr.length - 1; while (hi - lo > 1) { const mid = (lo + hi) >> 1; arr[mid].t <= t ? (lo = mid) : (hi = mid); } return Math.abs(arr[lo].t - t) <= Math.abs(arr[hi].t - t) ? arr[lo] : arr[hi]; };
const niceStep = (span, n = 4) => { const raw = span / n || 1; const p = 10 ** Math.floor(Math.log10(raw)); const m = raw / p; return (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p; };
const tip = () => $("#tooltip");
function showTip(evt, html) {
  const t = tip();
  t.innerHTML = html;
  t.classList.add("show");
  let x = evt.clientX + 16, y = evt.clientY + 16;
  if (x + t.offsetWidth > window.innerWidth - 8) x = evt.clientX - t.offsetWidth - 16;
  if (y + t.offsetHeight > window.innerHeight - 8) y = evt.clientY - t.offsetHeight - 16;
  t.style.left = `${x}px`; t.style.top = `${y}px`;
}
const hideTip = () => tip().classList.remove("show");
const row = (color, label, value) => `<div class="row"><span><i style="background:${color}"></i>${label}</span><span>${value}</span></div>`;
const legend = (items) => items.map(([cls, label]) => `<span><i class="key ${cls}" aria-hidden="true"></i>${esc(label)}</span>`).join("");

/** Closed runs of rows as shaded bands. */
function closedBands(rows, seconds) {
  const out = [];
  rows.forEach((r, i) => {
    if (!r.closed) return;
    if (i && rows[i - 1].closed) out.at(-1).b = rows[i + 1]?.t ?? r.t + seconds;
    else out.push({ a: r.t, b: rows[i + 1]?.t ?? r.t + seconds });
  });
  return out;
}

/**
 * Line chart over time (engine renderMain/renderGap, generalised).
 * lines: [{ points: [{t, v}|null], color, cls? }]; zero: y value drawn dashed; tipFor(row) → html; dotsFor(row) → [{v, color}]
 */
function lineChart(host, { height, lines, bands, zero = null, yFmt, marker, rows, tipFor, dotsFor, endLabels = [] }) {
  host.innerHTML = "";
  const W = host.clientWidth;
  if (W < 200 || !rows.length) return;
  const narrow = W < 640;
  const ml = 64, mr = narrow ? 24 : 120, mt = 34, mb = 36, H = height;
  const x0 = rows[0].t, x1 = rows.at(-1).t + state.data.interval_seconds;
  const X = (t) => ml + ((t - x0) / (x1 - x0)) * (W - ml - mr);
  const values = lines.flatMap((l) => l.points.filter(Boolean).map((p) => p.v));
  if (zero != null) values.push(zero);
  let lo = Math.min(...values), hi = Math.max(...values);
  if (lo === hi) { lo -= 1; hi += 1; }
  const step = niceStep(hi - lo);
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const Y = (v) => mt + ((hi - v) / (hi - lo)) * (H - mt - mb);
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, height: H });
  host.appendChild(svg);

  // closed-market bands
  const g = el("g", {}, svg);
  bands.forEach((b, i) => {
    const xa = Math.max(X(b.a), ml), xb = Math.min(X(b.b), W - mr);
    el("rect", { x: xa, y: mt, width: Math.max(0, xb - xa), height: H - mt - mb, fill: "rgba(255,255,255,.05)" }, g);
    if (!narrow && xb - xa > 140 && i < 12) text(g, xa + 10, H - mb - 12, "Market closed", "band-label");
  });

  // grid + axes
  const grid = el("g", { class: "grid" }, svg);
  for (let v = lo; v <= hi + step / 2; v += step) {
    el("line", { x1: ml, x2: W - mr, y1: Y(v), y2: Y(v) }, grid);
    text(svg, ml - 10, Y(v) + 4, yFmt(v, step), "ax", "end");
  }
  const days = [];
  for (let t = x0; t <= x1; t += 3600) if (!days.length || dayKey(t) !== days.at(-1).key) days.push({ t, key: dayKey(t) });
  const every = Math.max(1, Math.ceil(days.length / (narrow ? 4 : 9)));
  days.forEach((d, i) => {
    if (i) el("line", { x1: X(d.t), x2: X(d.t), y1: H - mb, y2: H - mb + 6, stroke: "#404B51" }, svg);
    if (i % every) return;
    const at = every === 1 ? Math.min(d.t + 12 * 3600, (days[i + 1]?.t ?? x1) - 1800) : d.t;
    text(svg, X(Math.max(at, x0 + 1800)), H - 10, dayLabel(d.t), "ax ax-day", "middle");
  });

  if (zero != null) el("line", { x1: ml, x2: W - mr, y1: Y(zero), y2: Y(zero), class: "zero-line" }, svg);
  if (marker && marker.t > x0 && marker.t < x1) {
    el("line", { x1: X(marker.t), x2: X(marker.t), y1: mt - 14, y2: H - mb, class: "event-line" }, svg);
    text(svg, X(marker.t) + 8, mt - 2, `${clock(marker.t)} ET`, "ann");
    text(svg, X(marker.t) + 8, mt + 13, marker.label, "ann-sub");
  }
  lines.forEach((l) => el("path", { d: pathOf(l.points, X, Y), fill: "none", stroke: l.color, "stroke-width": 2, "stroke-linejoin": "round", class: l.cls || "" }, svg));
  if (!narrow) {
    const placed = [];
    endLabels.filter((e) => e.v != null).forEach((e) => {
      let y = Y(e.v) + 4;
      while (placed.some((p) => Math.abs(p - y) < 15)) y += 15;
      placed.push(y);
      text(svg, W - mr + 10, y, e.label, `end-label ${e.cls}`);
    });
  }

  // hover
  const hover = el("g", { style: "display:none" }, svg);
  const ch = el("line", { y1: mt, y2: H - mb, class: "crosshair" }, hover);
  const dots = [0, 1, 2].map(() => el("circle", { r: 4, stroke: "#15181A", "stroke-width": 2 }, hover));
  const hit = el("rect", { x: ml, y: mt, width: W - ml - mr, height: H - mt - mb, fill: "transparent" }, svg);
  hit.addEventListener("mousemove", (e) => {
    const r = svg.getBoundingClientRect();
    const t = x0 + (((e.clientX - r.left) * (W / r.width) - ml) / (W - ml - mr)) * (x1 - x0);
    const p = nearest(rows, t);
    hover.style.display = "";
    ch.setAttribute("x1", X(p.t)); ch.setAttribute("x2", X(p.t));
    const ds = dotsFor(p).filter((d) => d.v != null);
    dots.forEach((dot, i) => {
      dot.style.display = ds[i] ? "" : "none";
      if (ds[i]) { dot.setAttribute("cx", X(p.t)); dot.setAttribute("cy", Y(ds[i].v)); dot.setAttribute("fill", ds[i].color); }
    });
    showTip(e, tipFor(p));
  });
  hit.addEventListener("mouseleave", () => { hover.style.display = "none"; hideTip(); });
}

/* ── sections ── */
const isPerp = (ref) => ref?.provider === "hyperliquid";
function refLabel() {
  const ref = state.data.reference;
  if (!ref) return "Reference unavailable";
  if (isPerp(ref)) return `Hyperliquid ${ref.symbol} perp`;
  return `${state.config.ticker} in market hours, from ${ref.peers.length} other token${ref.peers.length > 1 ? "s" : ""}`;
}
const peerNames = (ref) => ref.peers.map((p) => `${p.symbol || shortAddr(p.address)} (${chainName(p.chain)})`).join(", ");
/** "NVDA's last market-hours price" or "the xyz:NVDA perp", for sentences. */
const refShort = () => (isPerp(state.data.reference) ? `the ${state.data.reference.symbol} perp` : `${state.config.ticker}'s last market-hours price`);

function renderHero() {
  const d = state.data, s = d.stats, cfg = state.config;
  const symbol = d.token.symbol || cfg.ticker;
  const title = cfg.display.title || `${symbol} on ${chainName(d.chain)} vs ${cfg.ticker}`; // a preset's title only for its own token (inputs.js)
  document.title = `${title} · Tokenized Stock vs Market`;
  $("#heroKicker").textContent = `${chainName(d.chain)} ${symbol} token vs ${d.reference ? (isPerp(d.reference) ? `${d.reference.symbol} perp` : `${cfg.ticker}'s market-hours price`) : cfg.ticker} · ${dayLabel(d.window.from)} → ${dayLabel(d.window.to - 1)}`;
  $("#heroTitle").textContent = title;
  const parts = [];
  if (d.reference && s.widest_gap_closed_pct != null) {
    parts.push(`While the market was closed, the token traded as far as ${signed(s.widest_gap_closed_pct)} from ${refShort()} (${clock(s.widest_gap_closed_at)} ET).`);
  }
  if (d.reference && s.median_abs_gap_open_pct != null) parts.push(`When both traded, the median gap was ${s.median_abs_gap_open_pct.toFixed(2)}%.`);
  if (d.reference && !isPerp(d.reference)) parts.push(`The stock price here comes from the stock's other tokens on Birdeye in market hours, not from Nasdaq.`);
  if (!d.reference) parts.push("No other token of this stock traded on Birdeye in this window: the token's own Birdeye price is shown, with the hours the US stock market is closed shaded.");
  if (cfg.display.note) parts.push(cfg.display.note);
  $("#heroLede").textContent = parts.join(" ");
  $("#tokenAddr").textContent = d.token.address;
  $("#birdeyeLink").href = `https://birdeye.so/token/${encodeURIComponent(d.token.address)}?chain=${encodeURIComponent(d.chain)}`;
}

function renderKpis() {
  const d = state.data, s = d.stats, last = s.last;
  const kpi = (k, v, sm, cls = "") => `<div class="kpi"><span>${esc(k)}</span><strong class="${cls}">${v}</strong><small>${esc(sm)}</small></div>`;
  const cards = [
    kpi("Token, last bar", usd(last.c), `${d.token.symbol || state.config.ticker} on ${chainName(d.chain)} · ${clock(last.t)} ET`),
    d.reference
      ? kpi("Reference, last bar", usd(last.ref), `${refLabel()} · ${last.ref_at ? clock(last.ref_at) : "—"} ET${last.closed ? (isPerp(d.reference) ? " · market closed" : " · held, market closed") : ""}`)
      : kpi("Reference", "N/A", `No other ${state.config.ticker} token traded on Birdeye`),
    kpi("Gap, last bar", d.reference ? signed(last.gap_pct) : "—", d.reference ? (isPerp(d.reference) ? "Token vs the perp" : "Token vs the reference") : "Needs a reference price", last.gap_pct != null && Math.abs(last.gap_pct) >= 1 ? "accent" : ""),
    kpi("Median gap, market open", s.median_abs_gap_open_pct == null ? "—" : `${s.median_abs_gap_open_pct.toFixed(2)}%`, s.median_abs_gap_open_pct == null ? "No bar inside US market hours" : `p90 ${s.p90_abs_gap_open_pct.toFixed(2)}% · ${s.open_bars} bars in US market hours`),
    kpi("Widest gap, market closed", signed(s.widest_gap_closed_pct), s.widest_gap_closed_at ? `${clock(s.widest_gap_closed_at)} ET · ${dur(s.minutes_apart_closed)} at least 1% apart` : "No closed hours with a reference in the window", "accent"),
  ];
  $("#kpis").innerHTML = cards.join("");
}

function renderPrice() {
  const d = state.data, rows = state.rows;
  // token first, the reference on top (engine order): most of the time they sit within a fraction of a percent
  const lines = [{ points: rows.map((r) => ({ t: r.t, v: r.c })), color: ON }];
  const others = d.reference && !isPerp(d.reference);
  if (others) lines.push({ points: rows.map((r) => (r.closed && r.live != null ? { t: r.t, v: r.live } : null)), color: OTHERS });
  if (d.reference) lines.push({ points: rows.map((r) => (r.ref != null ? { t: r.t, v: r.ref } : null)), color: OFF });
  const symbol = d.token.symbol || state.config.ticker;
  $("#priceLegend").innerHTML = legend([
    ["key-on", `${symbol} token (Birdeye Data)`],
    ...(d.reference ? [["key-off", refLabel()]] : []),
    ...(others ? [["key-others", "Other tokens while closed"]] : []),
    ["key-band", "US stock market closed"],
  ]);
  $("#priceLede").textContent = d.reference
    ? (isPerp(d.reference)
      ? `The reference is the Hyperliquid ${d.reference.symbol} perp, which trades around the clock (optional, not Birdeye data). Shaded hours are when the US stock market is closed.`
      : `The reference is the median price of ${peerNames(d.reference)} while the US market is open, when they track the stock. In shaded hours the market is closed, so it stays at its last market-hours price.`)
    : "Reference unavailable: only the token's Birdeye price is drawn. Shaded hours are when the US stock market is closed.";
  const last = rows.at(-1);
  lineChart($("#priceChart"), {
    height: 400, rows, lines, bands: closedBands(rows, d.interval_seconds), marker: d.marker,
    yFmt: (v, step) => `$${v.toLocaleString("en-US", { maximumFractionDigits: step < 1 ? 2 : 0 })}`,
    endLabels: [{ v: last.c, label: `Token ${usd(last.c)}`, cls: "ann-on" }, ...(d.reference ? [{ v: last.ref, label: `Ref ${usd(last.ref)}`, cls: "ann-off" }] : [])],
    dotsFor: (r) => [{ v: r.c, color: ON }, { v: r.ref, color: OFF }],
    tipFor: (r) => `<b>${clock(r.t)} ET</b>${row(ON, "Token", usd(r.c))}${d.reference ? row(OFF, "Reference", usd(r.ref)) : ""}${others && r.closed && r.live != null ? row(OTHERS, "Other tokens", usd(r.live)) : ""}${r.gap != null ? row(ON, "Gap", signed(r.gap)) : ""}${row("#57656E", "Volume", money(r.v))}${r.closed ? '<div class="row"><span class="na">US stock market closed</span></div>' : ""}`,
  });
}

// "moved with it" only when the token stayed within the same 1% this page calls "apart"
const othersSentence = (apart) => (apart < 1
  ? ` The other tokens moved with it: never more than ${apart.toFixed(2)}% apart.`
  : ` It did not move with the other tokens: at its furthest it was ${apart.toFixed(2)}% from them.`);

function renderGap() {
  const d = state.data, rows = state.rows, s = d.stats;
  $("#gapSection").hidden = !d.reference;
  if (!d.reference) return;
  const lines = [{ points: rows.map((r) => (r.gap != null ? { t: r.t, v: r.gap } : null)), color: ON }];
  const others = !isPerp(d.reference);
  if (others) lines.unshift({ points: rows.map((r) => (r.closed && r.liveGap != null ? { t: r.t, v: r.liveGap } : null)), color: OTHERS });
  $("#gapLegend").innerHTML = legend([
    ["key-on", "Token vs reference"],
    ["key-off", "Reference = 0%"],
    ...(others ? [["key-others", "Other tokens while closed"]] : []),
  ]);
  const n = d.stretches.length;
  $("#gapLede").textContent = `0% is ${isPerp(state.data.reference) ? `the ${state.data.reference.symbol} perp` : `${state.config.ticker}'s market-hours price, held while the market is closed`}. ${n ? `${n} closed stretch${n > 1 ? "es" : ""} in the window; the token spent ${dur(s.minutes_apart_closed)} at least 1% away while the market was closed, as far as ${signed(s.widest_gap_closed_pct)}.${others && s.widest_gap_to_others_closed_pct != null ? othersSentence(s.widest_gap_to_others_closed_pct) : ""}` : "No closed stretch of an hour or more in this window."}`;
  const last = rows.at(-1);
  lineChart($("#gapChart"), {
    height: 340, rows, lines, bands: closedBands(rows, d.interval_seconds), zero: 0, marker: d.marker,
    yFmt: (v, step) => (v ? signed(v, step < 1 ? 1 : 0) : "0%"),
    endLabels: [{ v: 0, label: "Reference = 0%", cls: "ann-off" }, { v: last.gap, label: `Token ${signed(last.gap, 1)}`, cls: "ann-on" }],
    dotsFor: (r) => [{ v: r.gap, color: ON }],
    tipFor: (r) => `<b>${clock(r.t)} ET</b>${row(OFF, "Reference", usd(r.ref))}${row(ON, "Token", `${usd(r.c)} · ${signed(r.gap)}`)}${others && r.closed && r.live != null ? row(OTHERS, "Other tokens", `${usd(r.live)} · ${signed(r.liveGap)}`) : ""}`,
  });

  const cls = (v) => (v == null ? "" : v < 0 ? "neg" : v > 0 ? "pos" : "");
  $("#stretchCount").textContent = `${n} stretch${n === 1 ? "" : "es"} of 1h or more`;
  $("#stretchTable tbody").innerHTML = n
    ? d.stretches.map((x) => `<tr>
        <td class="when">${clock(x.start)} → ${x.open_ended ? "window end" : clock(x.end)}</td>
        <td class="right">${dur(x.minutes)}</td>
        <td class="right"><b>${usd(x.ref_before)}</b></td>
        <td class="right"><span class="${cls(x.token_move_pct)}">${signed(x.token_move_pct)}</span><br><small class="na">${usd(x.token_start)} → ${usd(x.token_end)}</small></td>
        <td class="right"><b>${signed(x.gap_end_pct)}</b></td>
        <td class="right">${signed(x.widest_gap_pct)}${x.widest_at ? `<br><small class="na">${clock(x.widest_at)}</small>` : ""}</td>
        <td class="right">${x.ref_reopen == null ? `<span class="closed">${x.open_ended ? "Not reopened yet" : "No reference price since the reopen"}</span>` : `<b>${usd(x.ref_reopen)}</b> <span class="${cls(x.reopen_move_pct)}">${signed(x.reopen_move_pct)}</span><br><small class="na">gap after ${signed(x.gap_after_reopen_pct)}</small>`}</td>
        <td class="right">${x.priced_pct == null ? '<span class="na">—</span>' : `<b>${Math.round(x.priced_pct)}%</b>`}</td>
        <td class="right">${money(x.volume_usd)}</td>
      </tr>`).join("")
    : `<tr><td colspan="9" class="na">No closed stretch of an hour or more in this window.</td></tr>`;
  $("#stretchNote").innerHTML = `<b>Matched the reference</b> = (token at the last closed bar − reference at close) ÷ (reference at reopening − reference at close), shown when the reference moved at least 0.5%. <b>Closed</b> = the US stock market in New York time: weekends, market holidays and 8pm–4am ET (from 5pm on early-close days); pre-market and after-hours count as open.`;
}

function renderTimeline() {
  const tl = state.timeline, d = state.data;
  $("#tlChain").textContent = chainName(d.chain);
  const host = $("#tlChart");
  $("#tlJob").hidden = !(tl && tl.available && tl.pending > 0);
  if (!tl) { $("#tlLede").textContent = "Loading the registry…"; host.innerHTML = ""; return; }
  if (tl.error || !tl.available) {
    $("#tlLede").textContent = tl.error ? `Timeline unavailable: ${tl.error}` : tl.reason;
    host.innerHTML = "";
    host.closest(".panel").hidden = true;
    return;
  }
  host.closest(".panel").hidden = false;
  const own = tl.token;
  const ownText = own
    ? own.in_registry
      ? `${own.symbol || "This token"} was deployed ${own.deployed_unix ? new Date(own.deployed_unix * 1000).toISOString().slice(0, 10) : "(date pending)"}${own.multiplier && Math.abs(own.multiplier - 1) > 1e-6 ? `; Robinhood lists a current multiplier of ${own.multiplier.toFixed(4)}, so the token can sit ${signed((own.multiplier - 1) * 100)} from the stock by design` : ""}.`
      : `This token is not in Robinhood's registry${own.deployed_unix ? ` (contract created ${new Date(own.deployed_unix * 1000).toISOString().slice(0, 10)} per Birdeye)` : ""}.`
    : "";
  $("#tlLede").textContent = `${tl.dated} of ${tl.registry_assets} stock tokens and tokenized ETFs in Robinhood's registry, dated by contract creation (UTC days). Busiest day ${tl.peak?.date} (${tl.peak?.new_tokens}). ${ownText}${tl.undated ? ` ${tl.undated} not dated yet.` : ""}${tl.note ? ` ${tl.note}` : ""}`;

  if (tl.pending > 0) {
    $("#tlJobBtn").textContent = `Date ${Math.min(tl.pending, tl.lookups_per_job)} more`;
    $("#tlJobNote").textContent = state.timelineNote || `${tl.pending} can still be looked up on Birdeye: up to ${tl.lookups_per_job} calls per click, a few clicks an hour per visitor.`;
  }

  host.innerHTML = "";
  const rows = tl.series.map(([date, add, cum]) => ({ t: Date.parse(`${date}T00:00:00Z`) / 1000, date, add, cum }));
  const W = host.clientWidth;
  if (W < 200 || !rows.length) return;
  const H = 230, ml = 56, mr = 72, mt = 24, mb = 32;
  const x0 = rows[0].t, x1 = rows.at(-1).t + 86400;
  const X = (t) => ml + ((t - x0) / (x1 - x0)) * (W - ml - mr);
  const maxAdd = Math.max(...rows.map((r) => r.add), 1), maxCum = rows.at(-1).cum || 1;
  const stepA = niceStep(maxAdd, 3), topA = Math.ceil(maxAdd / stepA) * stepA;
  const YA = (v) => mt + (1 - v / topA) * (H - mt - mb);
  const YC = (v) => mt + (1 - v / maxCum) * (H - mt - mb);
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, height: H });
  host.appendChild(svg);
  const grid = el("g", { class: "grid" }, svg);
  for (let v = 0; v <= topA; v += stepA) { el("line", { x1: ml, x2: W - mr, y1: YA(v), y2: YA(v) }, grid); text(svg, ml - 8, YA(v) + 4, String(v), "ax", "end"); }
  text(svg, ml - 8, mt - 10, "per day", "ax", "end");
  const stepC = niceStep(maxCum, 2);
  for (let v = 0; v < maxCum - stepC / 3; v += stepC) text(svg, W - mr + 8, YC(v) + 4, String(v), "ax ax-cum", "start");
  text(svg, W - mr + 8, YC(maxCum) + 4, `${maxCum} total`, "end-label ann-cum", "start");
  const months = rows.filter((r, i) => i === 0 || r.date.slice(8) === "01");
  months.forEach((m) => text(svg, X(m.t), H - 10, new Date(m.t * 1000).toLocaleString("en-US", { month: "short", day: m.date.slice(8) === "01" ? undefined : "numeric", timeZone: "UTC" }), "ax", "start"));
  const bw = Math.max(1, (W - ml - mr) / rows.length - 1);
  rows.forEach((r) => { if (r.add) el("rect", { x: X(r.t), y: YA(r.add), width: bw, height: YA(0) - YA(r.add), rx: Math.min(2, bw / 2), fill: BAR }, svg); });
  el("path", { d: pathOf(rows.map((r) => ({ t: r.t + 86400, v: r.cum })), X, YC), fill: "none", stroke: CUM, "stroke-width": 1.6 }, svg);
  if (own?.deployed_unix && own.deployed_unix >= x0 && own.deployed_unix < x1) {
    const x = X(own.deployed_unix);
    el("line", { x1: x, x2: x, y1: mt - 10, y2: H - mb, class: "event-line" }, svg);
    text(svg, x + 6, mt - 2, `${own.symbol || "This token"} deployed`, "ann");
  }
  const hit = el("rect", { x: ml, y: mt, width: W - ml - mr, height: H - mt - mb, fill: "transparent" }, svg);
  hit.addEventListener("mousemove", (e) => {
    const r = svg.getBoundingClientRect();
    const t = x0 + (((e.clientX - r.left) * (W / r.width) - ml) / (W - ml - mr)) * (x1 - x0);
    const p = rows.find((x) => t >= x.t && t < x.t + 86400) || rows.at(-1);
    showTip(e, `<b>${p.date} (UTC)</b>${row(BAR, "Deployed that day", p.add)}${row(CUM, "Total", p.cum)}`);
  });
  hit.addEventListener("mouseleave", hideTip);
}

function renderMethod() {
  const d = state.data, ref = d.reference, pc = d.pool_check;
  const items = [
    `<b>On-chain:</b> Birdeye Data <span class="mono">/defi/v3/ohlcv</span> (${esc(d.interval)} bars, USD) on x-chain <span class="mono">${esc(d.chain)}</span>, token <span class="mono">${esc(shortAddr(d.token.address))}</span>; name from <span class="mono">/defi/v3/token/meta-data/single</span>.`,
    isPerp(ref)
      ? `<b>Reference:</b> Hyperliquid <span class="mono">candleSnapshot</span> for <span class="mono">${esc(ref.symbol)}</span> (${esc(ref.interval)} bars), the optional perp set under More. Hyperliquid needs no key and is not Birdeye data; leave the field empty for the Birdeye reference.`
      : ref
      ? `<b>Reference:</b> median close of ${esc(peerNames(ref))}, Birdeye Data <span class="mono">/defi/v3/ohlcv</span> (${esc(ref.interval)} bars), found by <span class="mono">/defi/v3/search</span> for ${esc(state.config.ticker)} (or the list under More). Birdeye has no stock-exchange price, so this is not a Nasdaq quote: it is what the stock's other tokens trade at while the US market is open, held at that price while it is closed.`
      : `<b>Reference:</b> unavailable. No other ${esc(state.config.ticker)} token on Birdeye traded in this window.`,
    pc ? (pc.bars ? `<b>Pool check:</b> the token's USD candle vs its pool <span class="mono">${esc(shortAddr(pc.pool))}</span> (<span class="mono">/defi/v3/ohlcv/pair</span>): largest gap ${pc.max_abs_gap_pct.toFixed(2)}%, median ${pc.median_abs_gap_pct.toFixed(2)}% over ${pc.bars} bars. A small number rules out a pricing artifact from a busier non-USD pool.` : `<b>Pool check:</b> no candles for pool <span class="mono">${esc(shortAddr(pc.pool))}</span> in this window.`) : "",
    `<b>Deploy timeline:</b> membership from Robinhood's asset registry (<span class="mono">api.robinhood.com/rhj/assets</span>, chain 4663); deploy time from Birdeye <span class="mono">/defi/token_creation_info</span> (contract creation block). Robinhood Chain only.`,
    `Times are New York time (ET). Read ${esc(new Date(d.captured_at).toISOString().replace("T", " ").slice(0, 16))} UTC.`,
  ];
  $("#methodList").innerHTML = items.filter(Boolean).map((li) => `<li>${li}</li>`).join("");
}

function renderWarnings() {
  $("#warnings").innerHTML = (state.data?.warnings || []).map((w) => `<li>${esc(w)}</li>`).join("");
}

function renderAll() {
  if (!state.data) return;
  renderHero(); renderKpis(); renderPrice(); renderGap(); renderTimeline(); renderMethod(); renderWarnings();
}

/* ── data ── */
const unpack = (rows) => rows.map(([t, c, ref, gap, closed, live, liveGap, v, refT]) => ({ t, c, ref, gap, closed: Boolean(closed), live, liveGap, v, refT }));

async function getJson(path, query) {
  const response = await fetch(`${path}?${query}`, { cache: "no-store" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `${path} answered ${response.status}.`);
  return body;
}

async function load({ bypassCache = false } = {}) {
  if (state.loading) return;
  state.loading = true;
  $("#reloadBtn").disabled = true;
  setStatus("Loading", "loading");
  const query = new URLSearchParams(Inputs.toQuery(state.config));
  if (bypassCache) query.set("refresh", "1");
  const timeline = getJson("api/timeline", new URLSearchParams({ chain: state.config.chain, token: state.config.token })).catch((error) => ({ error: error.message }));
  try {
    state.data = await getJson("api/compare", query);
    state.rows = unpack(state.data.rows);
    showError();
    $("#main").hidden = false;
    renderAll();
    setStatus(state.data.reference ? `Live · ${state.data.interval} bars` : "Reference unavailable", state.data.reference ? "live" : "warning");
    state.timeline = await timeline;
    renderTimeline();
  } catch (error) {
    if (state.data) {
      showError(`Refresh failed: ${error.message} The last loaded data stays on screen.`);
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

// Dating the rest of the registry is a job (one Birdeye call per token): only this button starts it, by POST.
async function dateMoreTokens() {
  if (state.timelineJob || !state.config) return;
  state.timelineJob = true;
  state.timelineNote = "Looking up deploy dates on Birdeye…";
  $("#tlJobBtn").disabled = true;
  $("#tlJobNote").textContent = state.timelineNote;
  try {
    const query = new URLSearchParams({ chain: state.config.chain, token: state.config.token });
    const response = await fetch(`api/timeline?${query}`, { method: "POST", cache: "no-store" });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `api/timeline answered ${response.status}.`);
    state.timeline = body;
    state.timelineNote = `${body.lookups} looked up${body.pending ? `; ${body.pending} left` : ""}.`;
  } catch (error) {
    state.timelineNote = error.message;
  } finally {
    state.timelineJob = false;
    $("#tlJobBtn").disabled = false;
    renderTimeline();
  }
}

/* ── controls ── */
const FIELDS = { token: "#tokenInput", ticker: "#tickerInput", from: "#fromInput", to: "#toInput", peers: "#peersInput", perp: "#perpInput", pool: "#poolInput", marker: "#markerInput" };
function bindForm(presets, raw) {
  const select = $("#presetSelect");
  select.innerHTML = presets.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join("") + '<option value="">Any stock token…</option>';
  select.value = state.config?.presetId || "";
  const chainSelect = $("#chainSelect");
  chainSelect.innerHTML = Inputs.CHAINS.map((c) => `<option value="${c}">${esc(chainName(c))}</option>`).join("");
  const source = state.config || raw || {};
  chainSelect.value = Inputs.CHAINS.includes(source.chain) ? source.chain : Inputs.DEFAULT_CHAIN;
  Object.entries(FIELDS).forEach(([k, sel]) => { $(sel).value = source[k] || ""; });
  select.addEventListener("change", () => {
    if (select.value) { location.search = `?preset=${encodeURIComponent(select.value)}`; return; }
    // another stock token: none of the preset's values apply, the ones under More included
    Object.values(FIELDS).forEach((sel) => { $(sel).value = ""; });
    $("#formError").textContent = "";
    $("#tokenInput").focus();
  });
  $("#inputForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const raw = Object.fromEntries(Object.entries(FIELDS).map(([k, sel]) => [k, $(sel).value.trim()]));
    raw.chain = chainSelect.value;
    // a token typed over a preset's: the preset's pool and chart marker belong to the old token
    const was = state.config;
    if (was?.presetId && (raw.token.toLowerCase() !== was.token.toLowerCase() || raw.chain !== was.chain)) {
      for (const k of ["pool", "marker"]) if (raw[k] === was[k]) { raw[k] = ""; $(FIELDS[k]).value = ""; }
    }
    try {
      const clean = Inputs.validate(raw);
      $("#formError").textContent = "";
      const next = Inputs.toQuery(clean);
      if (state.config && next === Inputs.toQuery(state.config)) return; // already on screen
      location.search = `?${next}`;
    } catch (problem) {
      $("#formError").textContent = problem.message;
    }
  });
  $("#reloadBtn").addEventListener("click", () => state.config && load({ bypassCache: true }));
  $("#tlJobBtn").addEventListener("click", dateMoreTokens);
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
    setStatus("Invalid input", "warning");
    showError(resolved.error);
    return;
  }
  await load();
  let lastW = 0, timer;
  new ResizeObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const w = $("#priceChart").clientWidth;
      if (w && w !== lastW) { lastW = w; renderAll(); }
    }, 80);
  }).observe($("#main"));
})();
