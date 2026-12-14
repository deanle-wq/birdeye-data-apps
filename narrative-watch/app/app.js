/* Narrative Watch — new launchpad tokens named after a theme · Solana + BNB Chain · Powered by Birdeye Data
   Live: /api/snapshot counts and refreshes on the server for the input in the URL (inputs.js); the page polls it.
   A preset loads with a GET. A custom count starts only with a POST from the Count button (limited per
   visitor, capped in Birdeye calls on the server); the page then polls it with GETs while the tab is visible.
   All case wording (event, topic, marker) comes from the preset's or the input's `copy`. */

const CHAINS = { bsc: "BNB Chain", solana: "Solana" };
const ALL_SERIES = ["bsc", "solana"]; // stack order, bottom first; colours live in styles.css

const state = { snapshot: null, mode: null, nextAt: null, pollTimer: null, hover: null, query: null, paused: false, starting: false };
const isCustom = () => Boolean(state.query?.has("keywords"));

/* ── helpers ── */
const $ = (s, root = document) => root.querySelector(s);
const val = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const NA = '<span class="na">N/A</span>';
const esc = (v = "") => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (v, d = 1) => {
  const n = val(v);
  if (n === null) return "N/A";
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(a / 1e9).toFixed(d)}B`;
  if (a >= 1e6) return `$${(a / 1e6).toFixed(d)}M`;
  if (a >= 1e3) return `$${(a / 1e3).toFixed(0)}K`;
  return `$${a.toFixed(a > 0 && a < 10 ? 2 : 0)}`;
};
const integer = (v) => (val(v) === null ? "N/A" : Math.round(val(v)).toLocaleString("en-US"));
const compact = (v) => (val(v) === null ? "N/A" : val(v) >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : val(v) >= 1e4 ? `${Math.round(v / 1e3)}K` : integer(v));
const span = (hours) => (val(hours) === null ? "N/A" : hours >= 48 ? `${(hours / 24).toFixed(1)} days` : `${hours} hours`);
const shortAddr = (a = "") => (a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);
const after = (s) => {
  if (val(s) === null) return "N/A";
  if (s < 60) return `+${s}s`;
  if (s < 3600) return `+${Math.floor(s / 60)}m`;
  if (s < 86400) return `+${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
  return `+${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
};
const utc = (ms, opts = { timeStyle: "short" }) => new Date(ms).toLocaleString("en-GB", { ...opts, timeZone: "UTC" });
// Token pages live on Birdeye Terminal (the renamed Token Tracker): /<chain>/token/<address>
const birdeyeToken = (chain, a) => `https://birdeyeterminal.com/${chain}/token/${encodeURIComponent(a)}`;
const baselineWords = () => { const d = state.snapshot?.baseline_days ?? 2; return `${d} ${d === 1 ? "day" : "days"}`; };
const copy = () => state.snapshot?.config?.copy || {};
const cap = (s = "") => s.charAt(0).toUpperCase() + s.slice(1);
// a chain whose census failed before it counted anything: shown as "not read", never as 0
const unread = (c) => Boolean(state.snapshot?.meta?.chain_errors?.[c]) && !(state.snapshot.chains || []).find((x) => x.chain === c)?.launches;
const SERIES = () => ALL_SERIES.filter((c) => (state.snapshot?.config?.chains || ALL_SERIES).includes(c));
const chainNames = () => SERIES().slice().reverse().map((c) => CHAINS[c]).join(" and ");
// a chain whose source failed before anything was read has no count, which is not the same as 0
const readChains = () => SERIES().filter((c) => !unread(c));
const count = (c, n) => (unread(c) ? '<span class="na">not read</span>' : integer(n));
const hasBaseline = () => (state.snapshot?.baseline_days ?? 0) > 0;
const themeLabel = (id) => (state.snapshot.themes_rule || []).find((t) => t.id === id)?.label || id || "N/A";
const chainTag = (c) => `<span class="chain"><i class="key key-${c === "bsc" ? "bsc" : "sol"}" aria-hidden="true"></i>${esc(CHAINS[c] || c)}</span>`;

function setStatus(text, mode = "live") {
  $("#statusText").textContent = text;
  $("#statusDot").className = `dot ${mode}`;
}
function showError(message = "") {
  $("#errorBox").textContent = message;
  $("#errorBox").classList.toggle("show", Boolean(message));
}
// a custom count the server does not hold (never started, or its instance was shut down): offer to start it
function showStart(message = "") {
  $("#startText").textContent = message;
  $("#startBox").hidden = !message;
}
function kpi(label, value, detail = "", cls = "") {
  return `<div class="kpi"><span>${esc(label)}</span><strong class="${value === "N/A" ? "na" : cls}">${value}</strong>${detail ? `<small>${detail}</small>` : ""}</div>`;
}

/* ── logos: try each candidate, then a symbol monogram ── */
function logo(images, label) {
  const list = (images || []).filter(Boolean);
  const text = esc(String(label || "?").trim().slice(0, 3).toUpperCase());
  if (!list.length) return `<span class="logo ph" aria-hidden="true">${text}</span>`;
  return `<img class="logo" src="${esc(list[0])}" alt="" loading="lazy" referrerpolicy="no-referrer" data-next="${esc(list.slice(1).join(" "))}" data-fallback="${text}">`;
}
document.addEventListener("error", (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || img.dataset.fallback === undefined) return;
  const next = (img.dataset.next || "").split(" ").filter(Boolean);
  if (next.length) { img.dataset.next = next.slice(1).join(" "); img.src = next[0]; return; }
  const span = document.createElement("span");
  span.className = "logo ph";
  span.setAttribute("aria-hidden", "true");
  span.textContent = img.dataset.fallback;
  img.replaceWith(span);
}, true);

/* ── hero + KPIs ── */
function renderHero() {
  const t = state.snapshot.totals;
  const c = copy();
  const lift = val(t.lift) === null ? "" : ` That is ${t.lift}× the pace of the ${baselineWords()} before.`;
  const missing = SERIES().filter(unread).map((x) => CHAINS[x]).join(" and ");
  if (!readChains().length) { $("#heroLede").textContent = `${missing} could not be read, so there is no count yet.`; return; }
  $("#heroLede").innerHTML = `<b>${integer(t.themed_after)}</b> new launchpad ${esc(c.topic)} were deployed on ${esc(readChains().reverse().map((x) => CHAINS[x]).join(" and "))}${missing ? ` (${esc(missing)} could not be read)` : ""} in the ${span(t.hours_since_start)} since ${esc(c.event_long)}, ${integer(t.first_hour)} of them in the first hour.${lift}`;
}
function renderKpis() {
  const { totals: t, chains } = state.snapshot;
  const byChain = (c) => chains.find((x) => x.chain === c) || {};
  if (!readChains().length) { $("#kpis").innerHTML = kpi(`${cap(copy().topic)} deployed`, "N/A", "No chain could be read"); return; }
  $("#kpis").innerHTML = [
    kpi(`${cap(copy().topic)} deployed`, integer(t.themed_after), `${t.share_of_launches_pct ?? "N/A"}% of all ${compact(t.launches_after)} launches`, "accent"),
    hasBaseline()
      ? kpi(`Pace vs ${baselineWords()} before`, val(t.lift) === null ? "N/A" : `${t.lift}×`, `${t.per_day_after}/day since · ${t.per_day_before ?? "N/A"}/day before`)
      : kpi("Per day since", t.per_day_after ?? "N/A", "No baseline window for this input"),
    kpi(`First hour after ${copy().event}`, integer(t.first_hour), `${integer(t.first_day)} in the first 24 hours`),
    kpi("Over $10K liquidity", `${integer(t.over_10k)} of ${integer(t.themed_after)}`, SERIES().slice().reverse().map((c) => `${CHAINS[c]} ${unread(c) ? "not read" : integer(byChain(c).themed)}`).join(" · ")),
    t.peak ? kpi("Highest peak, new tokens", money(t.peak.peak_mc), `${esc(t.peak.symbol || "?")} · ${esc(CHAINS[t.peak.chain])} · now ${money(t.peak.market_cap)}`, "accent") : kpi("Highest peak, new tokens", "N/A"),
  ].join("");
}

/* ── hourly chart: stacked columns, BNB Chain at the base ── */
const SVG = "http://www.w3.org/2000/svg";
function niceStep(max) {
  const raw = Math.max(1, max) / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw);
}
function node(tag, attrs = {}, parent) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (parent) parent.appendChild(el);
  return el;
}
function topRounded(x, y, w, h, r) {
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}
function renderChart() {
  const { hourly = [], start_unix: start } = state.snapshot;
  const series = SERIES();
  const box = $("#chart");
  box.textContent = "";
  if (!hourly.length) { box.innerHTML = `<p class="note">${NA} No hourly data yet.</p>`; return; }
  const W = Math.max(320, box.clientWidth || 900);
  const H = W < 600 ? 220 : 280;
  const m = { top: 28, right: 8, bottom: 28, left: 36 };
  const pw = W - m.left - m.right;
  const ph = H - m.top - m.bottom;
  const totals = hourly.map((h) => series.reduce((s, c) => s + h[c], 0));
  const max = Math.max(1, ...totals);
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const y = (v) => m.top + ph - (v / top) * ph;
  const band = pw / hourly.length;
  const gap = band > 4 ? 2 : band > 2 ? 1 : 0;
  const bw = Math.max(1, Math.min(24, band - gap));
  const svg = node("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: "chart-svg", tabindex: 0, "aria-label": `${cap(copy().topic)} deployed per hour. Use the arrow keys to read each hour.` }, box);

  // grid + y ticks
  for (let v = 0; v <= top; v += step) {
    node("line", { x1: m.left, x2: W - m.right, y1: y(v), y2: y(v), class: "grid" }, svg);
    node("text", { x: m.left - 8, y: y(v) + 4, class: "tick", "text-anchor": "end" }, svg).textContent = v >= 1000 ? `${v / 1000}K` : v;
  }
  // x ticks at 00:00 UTC
  hourly.forEach((h, i) => {
    if (new Date(h.t * 1000).getUTCHours() !== 0) return;
    const x = m.left + i * band;
    node("line", { x1: x, x2: x, y1: m.top + ph, y2: m.top + ph + 4, class: "axis" }, svg);
    node("text", { x, y: H - 8, class: "tick", "text-anchor": "middle" }, svg).textContent = utc(h.t * 1000, { day: "numeric", month: "short" });
  });

  // columns
  hourly.forEach((h, i) => {
    const x = m.left + i * band + (band - bw) / 2;
    let base = 0;
    const segs = series.filter((s) => h[s] > 0);
    segs.forEach((s, j) => {
      const y0 = y(base);
      const y1 = y(base + h[s]);
      const isTop = j === segs.length - 1;
      const hgt = Math.max(1, y0 - y1 - (j > 0 ? 2 : 0)); // 2px surface gap between stacked segments
      const yy = y0 - hgt - (j > 0 ? 2 : 0) + (j > 0 ? 2 : 0);
      if (isTop && bw >= 6) node("path", { d: topRounded(x, y1, bw, y0 - y1 - (j > 0 ? 2 : 0), 4), class: `bar bar-${s}` }, svg);
      else node("rect", { x, y: Math.min(yy, y1), width: bw, height: hgt, class: `bar bar-${s}` }, svg);
      base += h[s];
    });
  });

  // the start marker
  const hi = Math.floor((start - hourly[0].t) / 3600);
  if (hi >= 0 && hi < hourly.length) {
    const x = m.left + hi * band + ((start - hourly[hi].t) / 3600) * band;
    node("line", { x1: x, x2: x, y1: m.top - 6, y2: m.top + ph, class: "marker" }, svg);
    node("text", { x: x + 6, y: m.top - 12, class: "marker-label" }, svg).textContent = `${copy().marker} · ${utc(start * 1000, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} UTC`;
    if (hasBaseline() && x - m.left > 110) node("text", { x: m.left + 4, y: m.top - 12, class: "tick" }, svg).textContent = `${baselineWords()} before`;
  }
  // one direct label: the busiest hour
  const peakI = totals.indexOf(max);
  const px = m.left + peakI * band + (band + bw) / 2;
  const right = px + 110 < W - m.right;
  const label = node("text", { x: right ? px + 6 : px - bw - 6, y: y(max) + 10, class: "value-label", "text-anchor": right ? "start" : "end" }, svg);
  label.textContent = `${max} in one hour`;

  // hover layer: one hit column per hour, bigger than the mark
  const hit = node("g", {}, svg);
  hourly.forEach((h, i) => {
    const r = node("rect", { x: m.left + i * band, y: m.top, width: Math.max(band, 1), height: ph, class: "hit" }, hit);
    r.addEventListener("pointerenter", () => showTip(i));
  });
  svg.addEventListener("pointerleave", hideTip);
  svg.addEventListener("keydown", (e) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const cur = state.hover ?? (hi >= 0 ? hi : 0);
    const next = e.key === "Home" ? 0 : e.key === "End" ? hourly.length - 1 : Math.min(hourly.length - 1, Math.max(0, cur + (e.key === "ArrowRight" ? 1 : -1)));
    showTip(next);
  });
  svg.addEventListener("focus", () => showTip(state.hover ?? (hi >= 0 ? hi : 0)));
  svg.addEventListener("blur", hideTip);

  function showTip(i) {
    state.hover = i;
    const h = hourly[i];
    const tip = $("#tooltip");
    tip.textContent = "";
    const head = document.createElement("div");
    head.className = "tip-head";
    head.textContent = `${utc(h.t * 1000, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} UTC · ${h.t >= start ? "after" : "before"} ${copy().event}`;
    tip.appendChild(head);
    for (const s of series) {
      const row = document.createElement("div");
      row.className = "tip-row";
      const b = document.createElement("b");
      b.textContent = unread(s) ? "not read" : String(h[s]);
      const k = document.createElement("i");
      k.className = `key key-${s === "bsc" ? "bsc" : "sol"}`;
      const span = document.createElement("span");
      span.textContent = CHAINS[s];
      row.append(b, k, span);
      tip.appendChild(row);
    }
    const tot = document.createElement("div");
    tot.className = "tip-row tip-total";
    tot.textContent = `${series.reduce((n, c) => n + h[c], 0)} ${copy().topic} in this hour`;
    tip.appendChild(tot);
    const x = m.left + i * band + band / 2;
    tip.style.left = `${Math.min(Math.max(8, x - 90), W - 196)}px`;
    tip.classList.add("show");
    hit.querySelectorAll(".hit").forEach((r, j) => r.classList.toggle("on", j === i));
  }
  function hideTip() {
    $("#tooltip").classList.remove("show");
    hit.querySelectorAll(".hit.on").forEach((r) => r.classList.remove("on"));
  }
}
function renderHourTable() {
  const { hourly = [] } = state.snapshot;
  $("#hourTable tbody").innerHTML = [...hourly].reverse().map((h) => `<tr>
    <td class="mono">${esc(utc(h.t * 1000, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }))}</td>
    <td class="right">${count("bsc", h.bsc)}</td><td class="right">${count("solana", h.solana)}</td><td class="right"><b>${h.bsc + h.solana}</b></td>
  </tr>`).join("");
}
// how many times faster than the baseline; a theme with no tokens before has no ratio
function pace(t) {
  if (!val(t.per_day_before)) return t.after ? '<span class="tag">None before</span>' : NA;
  const x = t.per_day_after / t.per_day_before;
  return `${x >= 10 ? Math.round(x) : x.toFixed(1)}×`;
}
function renderThemes() {
  const { themes = [], themes_rule: rules = [] } = state.snapshot;
  $("#beforeHead").textContent = hasBaseline() ? `Per day, ${baselineWords()} before` : "Per day before";
  $("#sinceHead").textContent = `New tokens since ${copy().event}`;
  $("#perDaySinceHead").textContent = `Per day since ${copy().event}`;
  const rule = (id) => (rules.find((r) => r.id === id)?.words || []).join(" · ");
  $("#themeTable tbody").innerHTML = themes.map((t) => `<tr>
    <td><span class="tag">${esc(t.label)}</span></td>
    <td class="mono rule">${esc(rule(t.id))}</td>
    <td class="right"><b>${integer(t.after)}</b></td>
    <td class="right">${t.per_day_after ?? "N/A"}</td>
    <td class="right">${t.per_day_before ?? "N/A"}</td>
    <td class="right">${pace(t)}</td>
    <td class="right">${SERIES().includes("bsc") ? count("bsc", t.bsc) : NA}</td>
    <td class="right">${SERIES().includes("solana") ? count("solana", t.solana) : NA}</td>
  </tr>`).join("");
  const t = state.snapshot.totals;
  const c = copy();
  const compare = hasBaseline()
    ? `<b>Per day</b> compares the ${span(t.hours_since_start)} since ${esc(c.event)} with the ${baselineWords()} before it, and <b>pace change</b> is the ratio of the two.`
    : `This input has no baseline window, so there is no pace change.`;
  $("#themeNote").innerHTML = `Each row counts new launchpad tokens whose name or ticker contains one of the words, in any letter case. A token that matches two themes counts once, in the first row it matches. ${compare} The chain columns split <b>new tokens since ${esc(c.event)}</b> by chain.`;
  $("#paceLede").textContent = hasBaseline()
    ? `The ${baselineWords()} before ${c.event} for comparison, then every hour since. ${t.per_day_before ?? "N/A"} ${c.topic} a day before, ${t.per_day_after} a day since.`
    : `Every hour since ${c.event}. ${t.per_day_after} ${c.topic} a day.`;
}

/* ── older tokens that woke up (B20 card anatomy) ── */
function renderRevived() {
  const { revived = [], revived_read_at: readAt } = state.snapshot;
  if (!revived.length) {
    $("#revivedList").innerHTML = `<div class="panel empty">${NA} No older ${esc(copy().topic)} with liquidity traded after ${esc(copy().event)} in the last search.</div>`;
  } else {
    $("#revivedList").innerHTML = revived.map((r) => {
      const mult = val(r.mc_before) && val(r.peak_mc) ? r.peak_mc / r.mc_before : null;
      return `<article class="revived-card">
        <div class="revived-head">
          <div class="coin">${logo(r.logos, r.symbol)}<div><b>${esc(r.symbol || "?")}</b><small>${esc(r.name || "")}</small></div></div>
          <a class="link-pill" href="${birdeyeToken(r.chain, r.address)}" target="_blank" rel="noreferrer" aria-label="Open ${esc(r.symbol || r.address)} on Birdeye Terminal">↗</a>
        </div>
        <div class="revived-tags">${chainTag(r.chain)}<span class="tag">${esc(themeLabel(r.theme))}</span><span class="tag">Created ${esc(utc(r.created * 1000, { dateStyle: "medium" }))}</span></div>
        <div class="revived-metrics">
          <div><span>MC before</span><b>${val(r.mc_before) === null ? NA : money(r.mc_before)}</b></div>
          <div><span>Peak since</span><b>${money(r.peak_mc)}${mult && mult >= 1.5 ? ` <em class="mult">${mult.toFixed(1)}×</em>` : ""}</b></div>
          <div><span>MC now</span><b>${money(r.market_cap)}</b></div>
          <div><span>Vol since</span><b>${money(r.volume_since_start)}</b></div>
        </div>
        <p class="revived-foot mono"><button class="ca-btn" type="button" data-copy="${esc(r.address)}" title="Copy ${esc(r.address)}">${esc(shortAddr(r.address))}</button> peak ${esc(utc(r.peak_at * 1000, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }))} UTC</p>
      </article>`;
    }).join("");
  }
  const startText = utc(state.snapshot.start_unix * 1000, { dateStyle: "medium", timeStyle: "short" });
  $("#revivedNote").innerHTML = `Found with Birdeye search (${esc((state.snapshot.config.search_keywords || []).join(", "))}): ${esc(copy().topic)} created before ${esc(startText)} UTC, with at least $3K liquidity, that traded at least $10K after it. Ranked by peak market cap since ${esc(copy().event)} (15-minute close). "MC before" is the last 15-minute close in the 3 days before ${esc(copy().event)}; N/A means it did not trade in those 3 days.${readAt ? ` Searched ${esc(utc(readAt * 1000, { dateStyle: "medium", timeStyle: "short" }))} UTC.` : ""}`;
}

/* ── table of new tokens ── */
function renderTable() {
  const { rows = [], totals: t } = state.snapshot;
  // N/A is "no number", so the under-$1K tag only rides a measured value
  const status = (r) => (val(r.liquidity) && r.liquidity < 1000 ? '<span class="tag">Under $1K</span>' : "");
  $("#tokenTable tbody").innerHTML = rows.map((r, i) => `<tr>
    <td class="rank-cell">${i + 1}</td>
    <td><div class="coin">${logo(r.logos, r.symbol)}<div><b>${esc(r.symbol || "?")}</b><small>${esc(r.name || "")}</small></div></div></td>
    <td>${chainTag(r.chain)}</td>
    <td><span class="tag">${esc(themeLabel(r.theme))}</span></td>
    <td class="ca"><button class="ca-btn" type="button" data-copy="${esc(r.address)}" title="Copy ${esc(r.address)}">${esc(shortAddr(r.address))}</button> <a class="link-pill" href="${birdeyeToken(r.chain, r.address)}" target="_blank" rel="noreferrer" aria-label="Open ${esc(r.symbol || r.address)} on Birdeye Terminal">↗</a></td>
    <td class="when"><b>${after(r.seconds_after_start)}</b><small>${esc(r.platform || "unknown")}</small></td>
    <td class="right">${val(r.liquidity) ? money(r.liquidity) : NA} ${status(r)}</td>
    <td class="right"><b>${val(r.volume_since_launch) === null ? NA : money(r.volume_since_launch)}</b></td>
    <td class="right">${val(r.peak_mc) === null ? NA : money(r.peak_mc)}</td>
    <td class="right">${val(r.market_cap) ? money(r.market_cap) : NA}</td>
  </tr>`).join("");
  $("#platformChips").innerHTML = (t.platforms || []).map((p) => `<span class="chip chip-sm">${esc(p.name)} <b>${integer(p.count)}</b></span>`).join("");
  const bsc = state.snapshot.chains.find((c) => c.chain === "bsc");
  $("#tableNote").innerHTML = `Top ${integer(rows.length)} of ${integer(t.themed_after)} new ${esc(copy().topic)} by volume since launch. <b>Deployed</b> is time after ${esc(copy().event_long)}. Liquidity under $1K is marked "Under $1K"; N/A means Birdeye reports none, which is usual for tokens still on a bonding curve. Peak MC is the highest 15-minute close.${bsc ? ` ${integer(bsc.unknown_volume)} BNB Chain tokens have no Birdeye price yet, so their volume shows N/A.` : ""}`;
}

/* ── sources ── */
function renderSources() {
  const { meta, totals: t, chains, completeness: c = {}, baseline_unix: b0, start_unix: h0, config } = state.snapshot;
  const chain = (id) => chains.find((x) => x.chain === id) || {};
  const windowEnd = config.end_unix ? `${utc(config.end_unix * 1000, { dateStyle: "medium", timeStyle: "short" })} UTC (fixed end)` : `${utc(Date.parse(meta.generated_at), { dateStyle: "medium", timeStyle: "short" })} UTC`;
  $("#windowText").textContent = `${utc(h0 * 1000, { dateStyle: "medium", timeStyle: "short" })} UTC → ${windowEnd}`;
  $("#baselineText").textContent = hasBaseline()
    ? `${utc(b0 * 1000, { dateStyle: "medium", timeStyle: "short" })} UTC → ${copy().event} · ${integer(t.themed_before)} ${copy().topic} in ${integer(t.launches_before)} launches`
    : "None for this input";
  $("#launchesHead").textContent = `Launches read since ${copy().event}`;
  $("#launchesText").textContent = SERIES().slice().reverse().map((id) => `${CHAINS[id]} ${unread(id) ? "not read" : integer(chain(id).launches)}`).join(" · ");
  $("#completeText").textContent = c.flap_events
    ? `Flap: ${integer(c.flap_events)} of ${integer(c.flap_nonce_span)} nonces read, ${c.flap_complete ? "none missing" : "gap found"} · four.meme: no counter to check`
    : !SERIES().includes("bsc") ? "Not counted for this input"
    : unread("bsc") ? "Not read"
    : meta.caught_up === false ? "Still reading the window"
    : meta.bsc_flap_gap_hours ? `Birdeye lists few or no Flap launches in ${integer(meta.bsc_flap_gap_hours)} hour${meta.bsc_flap_gap_hours === 1 ? "" : "s"} of the window, so the BNB Chain count is low there`
    : "Flap and four.meme launches listed in every busy hour of the window";
  $("#snapshotTime").textContent = `${utc(Date.parse(meta.generated_at), { dateStyle: "medium", timeStyle: "short" })} UTC · ${meta.birdeye_calls ?? "?"} Birdeye calls`;
}

function renderIdentity() {
  const c = copy();
  const chains = SERIES().slice().reverse();
  document.title = `${c.title} · ${cap(c.topic)} since ${c.event} · Birdeye Data`;
  $("#navProduct").textContent = c.title;
  $("#heroTitle").textContent = c.headline;
  $("#kickerChains").textContent = `Live · ${chains.map((id) => CHAINS[id]).join(" and ")} launchpads`;
  $("#startChip").textContent = `${c.marker}: ${utc(state.snapshot.start_unix * 1000, { dateStyle: "medium", timeStyle: "short" })} UTC`;
  $("#chainChip").textContent = `x-chain: ${chains.join(" · ")}`;
  $("#limitsNote").innerHTML = `<b>Limits:</b> only tokens deployed through Solana launchpads that Birdeye tracks, Flap and four.meme are counted. Tokens minted directly, outside any launchpad, are not. ${esc(c.disclaimer || "")} Quiet tokens keep the numbers from their last read; active ones refresh every 2 minutes. Not financial advice.`;
  document.querySelectorAll("[data-chain-key]").forEach((el) => { el.hidden = !chains.includes(el.dataset.chainKey); });
  $("#paceTitle").textContent = `${cap(c.topic)} deployed per hour`;
  $("#revivedTitle").textContent = `Older ${c.topic} that woke up`;
  $("#revivedLede").textContent = `Tokens with a matching name that existed before ${c.event} and traded after it.`;
  $("#tokensKicker").textContent = `Every new ${c.topic_one || c.topic}`;
}
function renderAll() {
  renderIdentity();
  renderHero();
  renderKpis();
  renderChart();
  renderHourTable();
  renderThemes();
  renderRevived();
  renderTable();
  renderSources();
  const meta = state.snapshot.meta || {};
  if (val(meta.call_cap)) $("#capCalls").textContent = integer(meta.call_cap);
  $("#lastUpdated").textContent = `${state.mode === "live" ? "Live" : "Saved snapshot"} · ${utc(Date.parse(meta.generated_at), { dateStyle: "medium", timeStyle: "short" })} UTC`;
  const errors = Object.entries(meta.chain_errors || {});
  if (errors.length) showError(`${errors.map(([c, m]) => `${CHAINS[c] || c} census unavailable (${m})`).join(" · ")}. ${SERIES().some((c) => !unread(c)) ? `${SERIES().filter((c) => !unread(c)).map((c) => CHAINS[c]).join(" and ")} is still counted${(meta.progress_pct ?? 100) < 100 ? `, ${meta.progress_pct}% of the window read so far` : ""}.` : "No chain could be read, so there is no count."}`);
  else if (meta.capped) showError(`Stopped at the cap of ${integer(meta.call_cap)} Birdeye calls for one count, ${meta.progress_pct ?? "?"}% of the window read${meta.solana_counted_through ? `, Solana launches through ${utc(Date.parse(meta.solana_counted_through))} UTC` : ""}. The numbers below are what was counted; press Count to give it another ${integer(meta.call_cap)} calls (it counts as one of your large jobs this hour).`);
  else if (meta.caught_up === false) showError(`Still counting: ${meta.progress_pct ?? "?"}% of the window read${meta.solana_counted_through ? `, Solana launches through ${utc(Date.parse(meta.solana_counted_through))} UTC` : ""}. The numbers rise as the census catches up; this page checks again in a few seconds while it stays open.${isCustom() ? ` The count runs in the server's memory: on a serverless deploy it continues only while the server instance stays warm, and it pauses while this tab is hidden. If the instance is shut down the count is lost and this page asks you to start it again.` : ""}`);
}

/* ── data loading + polling ── */
class HttpError extends Error {
  constructor(message, status, data = {}) { super(message); this.status = status; this.needsStart = Boolean(data.needs_start); }
}
// start = true: the POST that starts a custom count (only from the Count or Start button)
async function fetchSnapshot({ start = false } = {}) {
  const res = start
    ? await fetch("api/snapshot", { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(Object.fromEntries(state.query)) })
    : await fetch(`api/snapshot?${state.query}`, { cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(data.error || `HTTP ${res.status}`, res.status, data);
  if (!data.totals || !Array.isArray(data.rows)) throw new Error("malformed live payload");
  return { data, mode: "live" };
}
async function refresh({ start = false } = {}) {
  clearTimeout(state.pollTimer);
  state.pollTimer = null;
  // polling stops while the tab is hidden and resumes when it is visible again (visibilitychange below)
  if (!start && document.hidden) { state.paused = true; tickStatus(); return; }
  state.paused = false;
  if (start) { state.starting = true; showStart(""); setStatus("Starting the count · the first read takes up to a minute", "loading"); }
  else if (!state.snapshot) setStatus(isCustom() ? "Counting · the first read takes up to a minute" : "Loading", "loading");
  let poll = true;
  try {
    const { data, mode } = await fetchSnapshot({ start });
    state.snapshot = data;
    state.mode = mode;
    showStart("");
    showError(data.meta?.stale ? "The last live refresh failed; showing the most recent successful count." : "");
    renderAll();
  } catch (e) {
    if (e.needsStart) {
      // the server holds no count for this input: a URL alone never starts one
      poll = false;
      showError("");
      showStart(state.snapshot
        ? `The server no longer holds this count: its instance was shut down or restarted, which drops a count in progress. The numbers below are the last ones read. Start it again to keep counting from the beginning.`
        : `This count has not started on the server yet, or the server instance that held it was shut down. Start it to read every launch in the window: up to 30 minutes for a week, with this tab open.`);
      setStatus("Not started", "warning");
    } else {
      showError(`Could not ${start ? "start the count" : "load data"}: ${e.message}`);
      if (start && e.status === 429 && !state.snapshot) poll = false; // the visitor's large-job limit: nothing to poll yet
      if (!state.snapshot) setStatus("Error", "warning");
    }
  } finally {
    state.starting = false;
  }
  if (!poll) { state.nextAt = null; return; }
  const meta = state.snapshot?.meta || {};
  // poll fast while a census is still reading its window, even if one chain failed
  const catchingUp = meta.caught_up === false && !meta.capped && (meta.progress_pct ?? 100) < 100;
  const wait = !state.snapshot ? 30 : catchingUp ? 3 : meta.refresh_seconds || 120;
  state.nextAt = Date.now() + wait * 1000;
  state.pollTimer = setTimeout(refresh, wait * 1000);
  tickStatus();
}
function tickStatus() {
  if (state.paused) { setStatus("Paused · this tab is hidden", "warning"); return; }
  if (!state.snapshot || !state.nextAt) return;
  const left = Math.max(0, Math.round((state.nextAt - Date.now()) / 1000));
  const c = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  const meta = state.snapshot.meta || {};
  if (meta.capped) setStatus(`Stopped at the call cap · ${meta.progress_pct ?? "?"}% read`, "warning");
  else if (meta.caught_up === false && (meta.progress_pct ?? 100) < 100) setStatus(`Counting · ${meta.progress_pct ?? "?"}% read`, "loading");
  else setStatus(`Live · next refresh ${c}`, meta.stale ? "warning" : "live");
}

/* ── controls ── */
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
$("#startBtn").addEventListener("click", () => { if (!state.starting) refresh({ start: true }); });
let resizeTimer = null;
window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => state.snapshot && renderChart(), 150); });

/* ── input form: presets, or any keywords from the last 7 days ── */
const START_FLAG = "narrative-watch:start";
// true once, right after the Count button sent this tab here with this input
function takeStartFlag(query) {
  try {
    const flag = sessionStorage.getItem(START_FLAG);
    sessionStorage.removeItem(START_FLAG);
    return Boolean(flag) && flag === query.toString();
  } catch { return false; }
}
function bindInputForm(presets, presetId) {
  const select = $("#presetSelect");
  select.innerHTML = presets.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join("") + '<option value="">Custom keywords…</option>';
  select.value = presetId || "";
  const params = new URLSearchParams(location.search);
  $("#customFields").hidden = Boolean(presetId);
  $("#capHint").hidden = Boolean(presetId);
  $("#kwInput").value = params.get("keywords") || "";
  const start = params.get("start");
  const startDate = start && Number.isFinite(Date.parse(start)) ? new Date(start) : new Date(Date.now() - 86_400_000);
  $("#startInput").value = startDate.toISOString().slice(0, 16);
  $("#baselineInput").value = params.get("baseline_days") ?? "2";
  const chains = (params.get("chains") || "solana,bsc").split(",");
  document.querySelectorAll("[name=chain]").forEach((box) => { box.checked = chains.includes(box.value); });
  select.addEventListener("change", () => {
    if (select.value) location.search = `?preset=${encodeURIComponent(select.value)}`;
    else { $("#customFields").hidden = false; $("#capHint").hidden = false; $("#kwInput").focus(); }
  });
  $("#inputForm").addEventListener("submit", (e) => {
    e.preventDefault();
    $("#formError").textContent = "";
    if (select.value) { location.search = `?preset=${encodeURIComponent(select.value)}`; return; }
    const values = { keywords: $("#kwInput").value, start: `${$("#startInput").value}:00Z` };
    try {
      Inputs.validateCustom(values);
      const chosen = [...document.querySelectorAll("[name=chain]:checked")].map((b) => b.value);
      if (!chosen.length) throw new Error("Pick at least one chain.");
      const q = new URLSearchParams({ keywords: values.keywords, start: new Date(values.start).toISOString().replace(".000Z", "Z"), baseline_days: $("#baselineInput").value, chains: chosen.join(",") });
      // the URL keeps the input (a reload or a shared link continues the count the server holds);
      // the count itself starts with this POST, never from the URL
      if (state.starting) return;
      if (state.query?.toString() === q.toString()) { refresh({ start: true }); return; }
      // another input: load a fresh page, so no heading or number of the last one stays on screen
      // while the first read runs; the one-time flag in this tab tells that page to send the POST
      try { sessionStorage.setItem(START_FLAG, q.toString()); } catch { /* the page offers a Start button instead */ }
      location.search = `?${q}`;
    } catch (err) {
      $("#formError").textContent = err.message;
    }
  });
}

(async () => {
  try {
    const { query, presetId, presets } = await Inputs.resolve();
    state.query = query;
    bindInputForm(presets, presetId);
  } catch (e) {
    showError(`Could not load presets: ${e.message}`);
    return;
  }
  refresh({ start: isCustom() && takeStartFlag(state.query) });
  setInterval(tickStatus, 1000);
})();
