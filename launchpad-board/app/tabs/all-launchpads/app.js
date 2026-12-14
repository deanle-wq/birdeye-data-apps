/* Launchpad Radar: renders /api/radar for the input in the URL (inputs.js).
   A preset opens on its saved snapshot, labelled with its date. A chain + range is built live on the
   server only when "Build live" is pressed (POST); the page then polls while its tab is visible.
   Launchpad names, colours and chain copy come from the chain profile. */
(() => {
  "use strict";

  const $ = (s, root = document) => root.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const DAY = 86400;
  const WINDOW_KEY = { 1: "24h", 7: "7d", 30: "30d" };
  const REASONS = {
    implausible_trade_size: "Average trade above {maxAvgTrade}",
    few_holders: "Fewer than {minHolders} holders",
    volume_per_holder: "More than {maxPerHolder} per holder",
  };
  const PROVIDER_NAMES = { otc: "OTC", sapling: "Sapling", hooked: "Hooked" };
  const state = { snap: null, profile: null, input: null, mode: null, metric: "volume", mode2: "abs", grain: "day", window: 7, pad: null, bound: false, pollTimer: null, pollQuery: null, building: false, inFlight: false, limits: null, startQuery: null, startRange: null };
  // Fixed identity slots (colour follows the launchpad, never its rank). Everything else folds into Rest.
  const series = () => state.profile?.series || [];
  const colorOf = (id) => (series().includes(id) ? `var(--s${series().indexOf(id) + 1})` : "var(--rest)");

  // ---------- formatting ----------
  const UNITS = [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]];
  function compactParts(v) {
    const a = Math.abs(v);
    for (const [d, u] of UNITS) {
      if (a >= d) {
        const x = v / d;
        return { n: (Math.abs(x) >= 100 ? x.toFixed(0) : Math.abs(x) >= 10 ? x.toFixed(1) : x.toFixed(2)).replace(/\.0+$|(\.\d*?)0+$/, "$1"), u };
      }
    }
    return { n: Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(Math.abs(v) >= 10 ? 1 : 2).replace(/\.0+$|(\.\d*?)0+$/, "$1"), u: "" };
  }
  const fmtUsd = (v) => (v == null || !Number.isFinite(+v) ? "N/A" : (({ n, u }) => `$${n}${u}`)(compactParts(+v)));
  const fmtNum = (v) => (v == null || !Number.isFinite(+v) ? "N/A" : (({ n, u }) => `${n}${u}`)(compactParts(+v)));
  const fmtInt = (v) => (v == null ? "N/A" : Math.round(v).toLocaleString("en-US"));
  const fmtPct = (x, d = 1) => (x == null || !Number.isFinite(x) ? "N/A" : `${(x * 100).toFixed(d)}%`);
  const usdFig = (v) => {
    if (v == null) return `<span class="na">N/A</span>`;
    const { n, u } = compactParts(+v);
    return `<i class="u">$</i>${n}${u ? `<i class="u">${u}</i>` : ""}`;
  };
  const numFig = (v) => {
    if (v == null) return `<span class="na">N/A</span>`;
    if (Math.abs(v) < 100000) return fmtInt(v);
    const { n, u } = compactParts(+v);
    return `${n}${u ? `<i class="u">${u}</i>` : ""}`;
  };
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const dayLabel = (t) => { const d = new Date(t * 1000); return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`; };
  const hhmm = (t) => { const d = new Date(t * 1000); return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`; };
  const stamp = (t) => `${dayLabel(t)}, ${hhmm(t)} UTC`;
  // with the year, for a saved snapshot: its date is the first thing a reader needs
  const fullStamp = (t) => { const d = new Date(t * 1000); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${hhmm(t)} UTC`; };
  // Each stage of the build reads the API at its own moment (meta.readAt); older snapshots only have snapshotAt.
  const readAt = (kind) => (state.snap.meta.readAt && state.snap.meta.readAt[kind]) || state.snap.meta.snapshotAt;
  const ago = (t) => {
    const s = Math.max(0, Date.now() / 1000 - t);
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 172800) return `${Math.round(s / 3600)} h ago`;
    return `${Math.round(s / 86400)} days ago`;
  };
  const sum = (a) => a.reduce((x, y) => x + (y || 0), 0);

  // ---------- range ----------
  const nDays = () => state.snap.meta.days.length;
  const lastDay = () => state.snap.meta.days[nDays() - 1];
  const range = () => {
    const meta = state.snap.meta;
    if (meta.range) return meta.range;
    // snapshots saved by the original builder: 30 complete days plus today so far
    return { includesToday: meta.today0 === lastDay() + DAY, cohortDays: Math.min(7, nDays()) };
  };
  const rangeText = () => (nDays() === 1 ? dayLabel(lastDay()) : `${dayLabel(state.snap.meta.days[0])} to ${dayLabel(lastDay())}`);

  // ---------- logos: IPFS gateways in order, then wsrv.nl, then a monogram ----------
  function logoSources(url) {
    if (!url) return [];
    const m = String(url).match(/\/ipfs\/([^?#]+)/) || String(url).match(/^ipfs:\/\/(.+)$/);
    if (m) return [`https://ipfs.filebase.io/ipfs/${m[1]}`, `https://gateway.pinata.cloud/ipfs/${m[1]}`, `https://ipfs.io/ipfs/${m[1]}`];
    return [url, `https://wsrv.nl/?url=${encodeURIComponent(url)}&w=64&h=64`];
  }
  function logoHtml(url, symbol) {
    const srcs = logoSources(url);
    const mono = esc((symbol || "?").replace(/^\$/, "").slice(0, 2).toUpperCase());
    if (!srcs.length) return `<span class="logo ph" aria-hidden="true">${mono}</span>`;
    return `<img class="logo" src="${esc(srcs[0])}" data-next="${esc(srcs.slice(1).join(" "))}" data-mono="${mono}" alt="" width="28" height="28" loading="lazy" referrerpolicy="no-referrer">`;
  }
  document.addEventListener("error", (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.classList.contains("logo")) return;
    const rest = (img.dataset.next || "").split(" ").filter(Boolean);
    if (rest.length) { img.dataset.next = rest.slice(1).join(" "); img.src = rest[0]; return; }
    const ph = document.createElement("span");
    ph.className = "logo ph"; ph.setAttribute("aria-hidden", "true"); ph.textContent = img.dataset.mono || "?";
    img.replaceWith(ph);
  }, true);
  const tokenLink = (addr) => String(state.profile?.tokenUrl || "https://birdeye.so/token/{address}").replace("{address}", encodeURIComponent(addr));
  function coinHtml(t) {
    return `<div class="coin">${logoHtml(t.logo, t.symbol)}<div><a href="${esc(tokenLink(t.address))}" target="_blank" rel="noreferrer">${esc(t.symbol || t.address.slice(0, 6))}</a><small>${esc(t.name || "")}</small></div></div>`;
  }

  // ---------- data shaping ----------
  const rows = () => state.snap.rows;
  const rowById = (id) => rows().find((r) => r.id === id);
  const vol = (r, key) => (r.windows ? r.windows[key].volume : null);
  function seriesGroups(metric) {
    const pick = (r) => (metric === "volume" ? r.daily.volume : metric === "launches" ? r.daily.launches : r.daily.grads);
    const named = series().map(rowById).filter(Boolean).map((r) => ({ id: r.id, label: r.label, color: colorOf(r.id), values: pick(r) || r.daily.launches.map(() => 0), members: [r.label] }));
    const rest = rows().filter((r) => !series().includes(r.id) && pick(r));
    const restValues = state.snap.meta.days.map((_, i) => sum(rest.map((r) => pick(r)[i])));
    const out = named.filter((g) => sum(g.values) > 0);
    if (sum(restValues) > 0) out.push({ id: "rest", label: "Rest", color: "var(--rest)", values: restValues, members: rest.filter((r) => sum(pick(r)) > 0).map((r) => r.label) });
    return out;
  }
  function weekStart(t) { return t - ((Math.floor(t / DAY) + 3) % 7) * DAY; } // Monday 00:00 UTC
  function grouped(groups) {
    const days = state.snap.meta.days;
    if (state.grain === "day") return { labels: days.map((t) => ({ t, text: dayLabel(t), full: dayLabel(t) })), groups };
    const keys = [];
    const idx = days.map((t) => { const w = weekStart(t); if (!keys.includes(w)) keys.push(w); return keys.indexOf(w); });
    const counts = keys.map((_, k) => idx.filter((i) => i === k).length);
    return {
      labels: keys.map((w, k) => ({ t: w, text: dayLabel(w), full: `Week of ${dayLabel(w)}${counts[k] < 7 ? ` (${counts[k]} of 7 days)` : ""}` })),
      groups: groups.map((g) => ({ ...g, values: keys.map((_, k) => sum(g.values.filter((_, i) => idx[i] === k))) })),
    };
  }

  // ---------- svg helpers ----------
  // Round tick step (1, 2, 2.5 or 5 × 10^k) and the axis max it implies, 3 to 5 gridlines.
  function niceScale(v) {
    if (!(v > 0)) return { max: 1, step: 0.25 };
    const raw = v / 4, p = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw);
    return { max: step * Math.ceil(v / step), step };
  }
  function placeTip(tip, box, x, y) {
    const w = tip.offsetWidth || 250;
    const left = x + 14 + w > box.clientWidth ? Math.max(0, x - w - 14) : x + 14;
    tip.style.left = `${left}px`;
    tip.style.top = `${Math.max(0, y)}px`;
  }

  // ---------- daily stacked chart ----------
  function renderDaily() {
    const box = $("#dailyChart");
    const { labels, groups } = grouped(seriesGroups(state.metric));
    const n = labels.length;
    const W = Math.max(320, box.clientWidth || 900);
    const H = W < 600 ? 260 : 330;
    const m = { l: state.mode2 === "share" ? 44 : 58, r: 8, t: 10, b: 26 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const totals = labels.map((_, i) => sum(groups.map((g) => g.values[i])));
    const scale = state.mode2 === "share" ? { max: 1, step: 0.25 } : niceScale(Math.max(0, ...totals));
    const max = scale.max;
    const y = (v) => m.t + ih - (v / max) * ih;
    const band = iw / Math.max(1, n), bw = Math.min(state.grain === "week" ? 64 : 26, band * 0.74);
    const isUsd = state.metric === "volume";
    const fmtAxis = (v) => (state.mode2 === "share" ? `${Math.round(v * 100)}%` : isUsd ? fmtUsd(v) : fmtNum(v));
    let svg = "";
    for (let k = 0; k * scale.step <= max + 1e-9; k++) {
      const v = k * scale.step, yy = y(v);
      svg += `<line class="${k ? "grid" : "axis"}" x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}"/>`;
      svg += `<text class="tick" x="${m.l - 8}" y="${yy + 3.5}" text-anchor="end">${esc(fmtAxis(v))}</text>`;
    }
    const every = state.grain === "week" ? 1 : Math.ceil(n / (W < 600 ? 5 : 8));
    labels.forEach((lab, i) => {
      const cx = m.l + band * i + band / 2;
      if ((n - 1 - i) % every === 0) svg += `<text class="tick" x="${cx}" y="${H - 8}" text-anchor="middle">${esc(lab.text)}</text>`;
      const total = totals[i];
      if (total > 0) {
        let acc = 0;
        const segs = groups.map((g) => ({ g, v: g.values[i] })).filter((s) => s.v > 0);
        segs.forEach((s, j) => {
          const v0 = state.mode2 === "share" ? acc / total : acc;
          acc += s.v;
          const v1 = state.mode2 === "share" ? acc / total : acc;
          const yb = y(v0), yt = y(v1);
          const top = j === segs.length - 1;
          const gap = !top && yb - yt > 3 ? 2 : 0;
          const h = Math.max(0, yb - yt - gap), x0 = cx - bw / 2, r = top ? Math.min(4, h, bw / 2) : 0;
          if (h <= 0) return;
          const yy = yt + gap;
          svg += r > 0
            ? `<path class="seg-rect" style="fill:${s.g.color}" d="M${x0},${yb} V${yy + r} Q${x0},${yy} ${x0 + r},${yy} H${x0 + bw - r} Q${x0 + bw},${yy} ${x0 + bw},${yy + r} V${yb} Z"/>`
            : `<rect class="seg-rect" style="fill:${s.g.color}" x="${x0}" y="${yy}" width="${bw}" height="${h}"/>`;
        });
      }
      svg += `<rect class="col-hit" data-i="${i}" x="${m.l + band * i}" y="${m.t}" width="${band}" height="${ih}" tabindex="0" aria-label="${esc(lab.full)}: ${esc(isUsd ? fmtUsd(total) : fmtInt(total))}"/>`;
    });
    box.innerHTML = `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc($("#dailyTitle").textContent)}">${svg}</svg><div class="tooltip" role="tooltip"></div>`;
    const tip = $(".tooltip", box);
    const show = (el, evt) => {
      box.querySelectorAll(".col-hit.on").forEach((h) => h.classList.remove("on"));
      el.classList.add("on");
      const i = +el.dataset.i, total = totals[i];
      const lines = groups.slice().reverse().filter((g) => g.values[i] > 0).map((g) =>
        `<div class="tip-row"><span><i class="key" style="background:${g.color}"></i>${esc(g.label)}</span><b>${esc(isUsd ? fmtUsd(g.values[i]) : fmtInt(g.values[i]))}${total ? ` · ${fmtPct(g.values[i] / total, g.values[i] / total < 0.1 ? 1 : 0)}` : ""}</b></div>`).join("");
      tip.innerHTML = `<div class="tip-head">${esc(labels[i].full)}</div>${lines || `<div class="tip-row"><span>No activity</span></div>`}<div class="tip-total">Total ${esc(isUsd ? fmtUsd(total) : fmtInt(total))}</div>`;
      tip.classList.add("show");
      const r = box.getBoundingClientRect();
      const x = evt && evt.clientX != null ? evt.clientX - r.left : m.l + band * i + band;
      placeTip(tip, box, x, m.t);
    };
    box.querySelectorAll(".col-hit").forEach((el) => {
      el.addEventListener("mousemove", (e) => show(el, e));
      el.addEventListener("focus", () => show(el));
      el.addEventListener("mouseleave", () => { tip.classList.remove("show"); el.classList.remove("on"); });
      el.addEventListener("blur", () => { tip.classList.remove("show"); el.classList.remove("on"); });
    });

    $("#dailyLegend").innerHTML = groups.map((g) =>
      `<span title="${esc(g.members.join(", "))}"><i class="sw" style="background:${g.color}"></i>${esc(g.label)}${g.id === "rest" ? ` (${g.members.length})` : ""}</span>`).join("")
      || `<span>No ${state.metric === "volume" ? "volume" : state.metric} in this range</span>`;
    const head = `<tr><th scope="col">${state.grain === "week" ? "Week" : "Day (UTC)"}</th>${groups.map((g) => `<th scope="col" class="right">${esc(g.label)}</th>`).join("")}<th scope="col" class="right">Total</th></tr>`;
    const body = labels.map((lab, i) => `<tr><td>${esc(lab.full)}</td>${groups.map((g) => `<td class="right">${esc(isUsd ? fmtUsd(g.values[i]) : fmtInt(g.values[i]))}</td>`).join("")}<td class="right"><b>${esc(isUsd ? fmtUsd(totals[i]) : fmtInt(totals[i]))}</b></td></tr>`).reverse().join("");
    $("#dailyTable").innerHTML = `<table class="table-compact"><thead>${head}</thead><tbody>${body}</tbody></table>`;

    const rest = groups.find((g) => g.id === "rest");
    const notes = [];
    if (rest) notes.push(`<b>Rest</b> is ${esc(rest.members.join(", "))}.`);
    const copy = state.profile.copy || {};
    if (state.metric === "volume") {
      const cov = rows().filter((r) => r.volumeCoverage && r.volumeCoverage.share != null && r.windows && r.windows["30d"].volume > 0)
        .sort((a, b) => b.windows["30d"].volume - a.windows["30d"].volume).slice(0, 6)
        .map((r) => `${esc(r.label)} ${fmtPct(r.volumeCoverage.share, 0)} (${fmtInt(r.volumeCoverage.tokens)} tokens)`);
      const d = state.snap.definitions;
      notes.push(`Daily volume adds up the daily candles of the tokens that carry ${fmtPct(d.ohlcvCoverage, 0)} of each launchpad's credible 30-day volume, up to ${fmtInt(d.ohlcvMaxTokens)} tokens per launchpad.${cov.length ? ` Share of 30-day volume covered: ${cov.join(" · ")}.` : ""} The rest of the page uses every token above the floor.`);
    } else if (state.metric === "grads") {
      notes.push(esc(copy.graduations_note || "Graduations are counted on the day they happened, from Birdeye's graduated flag. Each launchpad sets its own bar, so compare a launchpad with itself over time."));
    } else {
      notes.push(esc(copy.launches_note || "Launches are counted on the day the token was created."));
    }
    $("#dailyNote").innerHTML = notes.join(" ");
  }

  // ---------- identity, KPIs, hero, cards ----------
  function renderIdentity() {
    const label = state.profile.label;
    const title = `${label} Launchpad Radar`;
    document.title = `${title} · launches, graduations and volume per launchpad · Birdeye Data`;
    $("#metaDescription").setAttribute("content", state.profile.copy?.description || `Daily launches, graduations and volume for every ${label} launchpad, measured token by token with Birdeye Data.`);
    $("#navProduct").textContent = title;
    $("#heroTitle").textContent = title;
    $("#heroKicker").textContent = `${label} · every launchpad · Birdeye Data`;
    $("#chainTitle").textContent = `${label} backdrop`;
  }

  function renderTop() {
    const s = state.snap, meta = s.meta, rs = rows(), rg = range(), label = state.profile.label;
    const yday = lastDay();
    const v24 = sum(rs.map((r) => vol(r, "24h")));
    const v1h = sum(rs.map((r) => r.volume1h));
    const launchedY = sum(rs.map((r) => r.daily.launches.at(-1)));
    const gradsY = sum(rs.map((r) => r.daily.grads.at(-1)));
    const launchedT = sum(rs.map((r) => r.today.launches));
    const gradsT = sum(rs.map((r) => r.today.grads));
    const tokens24 = sum(rs.map((r) => (r.windows ? r.windows["24h"].tokens : 0)));
    const lead = rs.filter((r) => r.windows).sort((a, b) => vol(b, "24h") - vol(a, "24h"))[0];
    const chain = s.chain, cLast = chain.days.length - 1;
    const active = rs.filter((r) => sum(r.daily.launches) > 0).length;

    $("#heroLede").innerHTML = `On ${esc(dayLabel(yday))} (UTC), ${esc(label)} launchpads launched <b>${fmtInt(launchedY)}</b> tokens and graduated <b>${fmtInt(gradsY)}</b>. `
      + (v24 > 0 && lead ? `Their tokens traded <b>${fmtUsd(v24)}</b> of credible volume in the 24 hours to ${esc(stamp(readAt("volume")))}, and ${esc(lead.label)} carried <b>${fmtPct(vol(lead, "24h") / v24, 0)}</b> of it.` : "No credible volume was measured.");
    $("#heroMeta").innerHTML = [
      state.mode === "saved" ? `Saved snapshot <b>${esc(fullStamp(meta.snapshotAt))}</b>` : `Built <b>${esc(stamp(meta.snapshotAt))}</b>`,
      `<b>${esc(rangeText())}</b> (${nDays()} ${nDays() === 1 ? "day" : "days"})`,
      `<b>${active}</b> launchpads with launches`,
      `Source <b>Birdeye Data</b>`,
    ].map((c) => `<span class="chip">${c}</span>`).join("");

    const kpis = [
      { fig: usdFig(v24), label: "Volume, last 24 hours", small: `<b>${fmtInt(tokens24)}</b> tokens, rolling to ${esc(stamp(readAt("volume")))}` },
      { fig: usdFig(v1h), label: "Volume, last hour", small: `Same tokens, the hour to ${esc(stamp(readAt("volume")))}` },
      { fig: numFig(launchedY), label: `Launched ${dayLabel(yday)}`, small: rg.includesToday ? `Today so far: <b>${fmtInt(launchedT)}</b>` : `Last day of the range` },
      { fig: numFig(gradsY), label: `Graduated ${dayLabel(yday)}`, small: rg.includesToday ? `Today so far: <b>${fmtInt(gradsT)}</b>` : `Last day of the range` },
      cLast >= 0
        ? { fig: numFig(chain.trades[cLast]), label: `${label} DEX trades ${dayLabel(chain.days[cLast])}`, small: `<b>${fmtInt(chain.activeTokens[cLast])}</b> tokens traded chain-wide` }
        : { fig: `<span class="na">N/A</span>`, label: `${label} DEX trades`, small: "Chain metrics unavailable" },
    ];
    $("#kpis").innerHTML = kpis.map((k, i) => `<div class="kpi"><em class="kpi-idx">[${String(i + 1).padStart(2, "0")}]</em><strong>${k.fig}</strong><span>${esc(k.label)}</span><small>${k.small}</small></div>`).join("");

    $("#today").hidden = !rg.includesToday;
    $("#todayLede").innerHTML = `Launches and graduations since 00:00 UTC, as of ${esc(stamp(readAt("counts")))}. The big figure is each launchpad's credible volume over the last 24 hours.`;
    const cards = rs.filter((r) => r.windows && vol(r, "24h") > 0).sort((a, b) => vol(b, "24h") - vol(a, "24h")).slice(0, 8);
    $("#padCards").innerHTML = cards.length ? cards.map((r) => `
      <button class="pad-card" type="button" data-pad="${esc(r.id)}" aria-pressed="${r.id === state.pad}">
        <div><div class="pad-card-head"><i class="sw" style="background:${colorOf(r.id)}" aria-hidden="true"></i><b>${esc(r.label)}</b></div><small class="pad-card-rail">${esc(r.rail)}</small></div>
        <div><div class="fig">${usdFig(vol(r, "24h"))}</div><div class="fig-label">Volume, 24h · ${fmtPct(vol(r, "24h") / v24, 1)}</div></div>
        <div class="pad-card-metrics">
          <div><span>Launched today</span><b>${fmtInt(r.today.launches)}</b></div>
          <div><span>Graduated today</span><b>${fmtInt(r.today.grads)}</b></div>
          <div><span>Volume, 1h</span><b>${fmtUsd(r.volume1h)}</b></div>
        </div>
      </button>`).join("") : `<p class="empty">No launchpad token passed the volume floor.</p>`;
    $("#padCards").querySelectorAll(".pad-card").forEach((b) => b.addEventListener("click", () => selectPad(b.dataset.pad, true)));

    $("#dailyKicker").textContent = nDays() === 30 ? "Last 30 days" : rangeText();
    const fresh = Date.now() / 1000 - meta.snapshotAt < 3 * 3600;
    setStatus(state.mode === "saved" ? `Saved snapshot · ${ago(meta.snapshotAt)}` : `Built ${ago(meta.snapshotAt)}`, fresh ? "live" : "warning");
    $("#footerText").innerHTML = `Data: Birdeye Data (${esc((meta.endpoints || []).join(", "))}). ${state.mode === "saved" ? `Saved snapshot of ${esc(fullStamp(meta.snapshotAt))}` : `Built ${esc(stamp(meta.snapshotAt))}`}, ${fmtInt(meta.calls)} calls, ${fmtInt(meta.computeUnits)} CU. Not financial advice.`;
  }

  // ---------- stats table ----------
  function windowStats(r, w) {
    const launches = sum(r.daily.launches.slice(-w));
    const grads = sum(r.daily.grads.slice(-w));
    const win = r.windows ? r.windows[WINDOW_KEY[w]] : null;
    return { launches, grads, volume: win ? win.volume : null, trades: win ? win.trades : null, tokens: win ? win.tokens : null };
  }
  function renderStats() {
    const w = state.window;
    const data = rows().map((r) => ({ r, ...windowStats(r, w) })).filter((x) => x.launches > 0 || (x.volume || 0) > 0)
      .sort((a, b) => (b.volume || 0) - (a.volume || 0) || b.launches - a.launches);
    const totalVol = sum(data.map((x) => x.volume)), maxShare = Math.max(0, ...data.map((x) => (x.volume || 0) / (totalVol || 1)));
    const body = data.map((x) => {
      const share = x.volume != null && totalVol ? x.volume / totalVol : null;
      const rate = x.launches ? (x.grads / x.launches) * 100 : null;
      return `<tr data-pad="${esc(x.r.id)}" class="${x.r.id === state.pad ? "on" : ""}" tabindex="0">
        <td><div class="padcell"><i class="sw" style="background:${colorOf(x.r.id)}" aria-hidden="true"></i><div><b>${esc(x.r.label)}</b><small>${esc(x.r.rail)} · ${esc(x.r.source)}</small></div></div></td>
        <td class="right">${fmtInt(x.launches)}</td>
        <td class="right">${fmtInt(x.grads)}</td>
        <td class="right">${rate == null ? `<span class="na">N/A</span>` : rate.toFixed(rate < 10 ? 2 : 1)}</td>
        <td class="right"><b>${x.volume == null ? `<span class="na">Not measured</span>` : fmtUsd(x.volume)}</b></td>
        <td class="right">${share == null ? "" : `<span class="sharebar"><i style="width:${Math.max(2, (share / (maxShare || 1)) * 64)}px"></i>${fmtPct(share)}</span>`}</td>
        <td class="right">${x.trades == null ? "" : fmtInt(x.trades)}</td>
        <td class="right">${x.tokens == null ? "" : fmtInt(x.tokens)}</td>
      </tr>`;
    }).join("") || `<tr><td colspan="8" class="empty">No launches or volume in this range.</td></tr>`;
    const tl = sum(data.map((x) => x.launches)), tg = sum(data.map((x) => x.grads));
    const foot = `<tfoot><tr><td>All launchpads</td><td class="right">${fmtInt(tl)}</td><td class="right">${fmtInt(tg)}</td><td class="right">${tl ? ((tg / tl) * 100).toFixed(2) : ""}</td><td class="right">${fmtUsd(totalVol)}</td><td class="right">100%</td><td class="right">${fmtInt(sum(data.map((x) => x.trades)))}</td><td class="right">${fmtInt(sum(data.map((x) => x.tokens)))}</td></tr></tfoot>`;
    const table = $("#statsTable");
    table.querySelector("tbody").innerHTML = body;
    table.querySelector("tfoot")?.remove();
    table.insertAdjacentHTML("beforeend", foot);
    table.querySelectorAll("tbody tr[data-pad]").forEach((tr) => {
      tr.addEventListener("click", () => selectPad(tr.dataset.pad, true));
      tr.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectPad(tr.dataset.pad, true); } });
    });
    const days = state.snap.meta.days, d = state.snap.definitions;
    $("#statsNote").innerHTML = `Launches and graduations: ${w === 1 ? esc(dayLabel(days.at(-1))) : `${esc(dayLabel(days.at(-w)))} to ${esc(dayLabel(days.at(-1)))}`} (UTC). `
      + `Volume, trades and tokens traded: the rolling ${WINDOW_KEY[w]} to ${esc(stamp(readAt("volume")))}, for tokens of any age launched on the launchpad, on every market they trade (bonding curve and the pools they graduate to). `
      + `Only tokens with at least ${fmtUsd(d.volumeFloor30d)} of 30-day volume are read, and volume that fails the credibility rules is left out (see the launchpad detail). Grads / 100 is graduations per 100 launches in the same window.`;
  }

  // ---------- league table: the last week of the range, followed ----------
  function renderLeague() {
    const days = state.snap.meta.days, n = range().cohortDays, d = state.snap.definitions;
    const from = days.at(-n), to = days.at(-1);
    $("#leagueKicker").textContent = n === 1 ? dayLabel(to) : `${dayLabel(from)} to ${dayLabel(to)}`;
    const data = rows().map((r) => ({ r, c: r.cohort || {} })).filter((x) => x.c.launched > 0 || x.c.alive > 0)
      .sort((a, b) => b.c.launched - a.c.launched);
    const measured = (r) => !(r.reported && !r.windows); // a list-only row (no trades on Birdeye) has launches only
    $("#leagueTable tbody").innerHTML = data.map(({ r, c }) => {
      const ok = measured(r);
      const cell = (v) => (ok ? fmtInt(v) : `<span class="na">N/A</span>`);
      return `<tr data-pad="${esc(r.id)}" tabindex="0">
        <td><div class="padcell"><i class="sw" style="background:${colorOf(r.id)}" aria-hidden="true"></i><div><b>${esc(r.label)}</b><small>${esc(r.rail)}</small></div></div></td>
        <td class="right"><b>${fmtInt(c.launched)}</b></td>
        <td class="right">${cell(c.graduated)}</td>
        <td class="right">${cell(c.alive)}</td>
        <td class="right">${cell(c.breakouts)}</td>
        <td class="right">${ok && c.launched ? fmtPct(c.graduated / c.launched, c.graduated / c.launched < 0.01 ? 2 : 1) : `<span class="na">N/A</span>`}</td>
      </tr>`;
    }).join("") || `<tr><td colspan="6" class="empty">No launches in the last week of this range.</td></tr>`;
    $("#leagueTable").querySelectorAll("tbody tr[data-pad]").forEach((tr) => {
      tr.addEventListener("click", () => selectPad(tr.dataset.pad, true));
      tr.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectPad(tr.dataset.pad, true); } });
    });
    $("#leagueNote").innerHTML = `Tokens created ${n === 1 ? `on ${esc(dayLabel(to))}` : `from ${esc(dayLabel(from))} to ${esc(dayLabel(to))}`} (UTC), followed to ${esc(stamp(readAt("counts")))}. `
      + `Still trading: ${d.aliveMinTrades24h}+ trades in the last 24 hours. Breakout: ${fmtUsd(d.breakoutMinMcap)}+ market cap, ${fmtUsd(d.breakoutMinLiquidity)}+ liquidity, market cap at most ${d.breakoutMaxMcapToLiquidity}x liquidity, ${d.breakoutMinWallets24h}+ wallets in 24h and 7-day volume of at least ${Math.round(d.breakoutMinTurnover7d * 100)}% of market cap. Still trading and breakouts are measured now.`;
  }

  // ---------- detail ----------
  function selectPad(id, scroll) {
    state.pad = id;
    $("#padSelect").value = id;
    document.querySelectorAll(".pad-card").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.pad === id)));
    document.querySelectorAll("#statsTable tbody tr").forEach((tr) => tr.classList.toggle("on", tr.dataset.pad === id));
    renderDetail();
    if (scroll) $("#detail").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
  function renderDetail() {
    const r = rowById(state.pad), d = state.snap.definitions;
    if (!r) return;
    $("#detailLede").innerHTML = `<b>${esc(r.label)}</b> · ${esc(r.rail)} · identified by ${esc(r.source.toLowerCase())}. ${esc(r.method)}`;

    // funnel: the last week of complete days in the range, followed to now
    const c = r.cohort || {};
    const days = state.snap.meta.days, n = range().cohortDays;
    const measured = !(r.reported && !r.windows) || c.graduated || c.alive;
    const steps = [
      { k: "Launched", s: n === 1 ? dayLabel(days.at(-1)) : `${dayLabel(days.at(-n))} to ${dayLabel(days.at(-1))}`, v: c.launched },
      { k: "Graduated", s: "so far", v: measured ? c.graduated : null },
      { k: "Still trading", s: `${d.aliveMinTrades24h}+ trades in 24h`, v: measured ? c.alive : null },
      { k: "Breakouts", s: `${fmtUsd(d.breakoutMinMcap)}+ market cap`, v: measured ? c.breakouts : null },
    ];
    $("#funnel").innerHTML = steps.map((st) => {
      const share = c.launched && st.v != null ? st.v / c.launched : null;
      return `<div class="fn-row"><span>${esc(st.k)}<small>${esc(st.s)}</small></span>
        <div class="fn-bar" aria-hidden="true"><i style="width:${share == null ? 0 : Math.max(0.3, share * 100)}%;background:${colorOf(r.id)}"></i></div>
        <b>${st.v == null ? `<span class="na">N/A</span>` : fmtInt(st.v)}<small>${share == null || st.k === "Launched" ? "&nbsp;" : `${fmtPct(share, share < 0.01 ? 2 : 1)} of launches`}</small></b></div>`;
    }).join("");
    $("#funnelNote").innerHTML = `Tokens created in the last ${n} complete UTC ${n === 1 ? "day" : "days"} of the range, followed to ${esc(stamp(readAt("counts")))}. A breakout also needs ${fmtUsd(d.breakoutMinLiquidity)} of liquidity, market cap at most ${d.breakoutMaxMcapToLiquidity}x liquidity, ${d.breakoutMinWallets24h}+ wallets trading in 24h and 7-day volume of at least ${Math.round(d.breakoutMinTurnover7d * 100)}% of market cap.`
      + (!measured ? ` Birdeye shows no trades for ${esc(r.label)}'s tokens, so only launches are measured.` : "");

    // volume left out, for the selected window
    const key = WINDOW_KEY[state.window];
    if (!r.windows) {
      $("#excluded").innerHTML = `<p class="empty">Volume is not measured for ${esc(r.label)}.</p>`;
      $("#excludedNote").textContent = "";
    } else {
      const ex = r.excluded[key] || {};
      const maxPH = d.maxPerHolder[key];
      const label = (k) => (REASONS[k] || k).replace("{maxAvgTrade}", fmtUsd(d.maxAvgTrade)).replace("{minHolders}", fmtInt(d.minHolders)).replace("{maxPerHolder}", fmtUsd(maxPH));
      const exRows = Object.entries(ex).sort((a, b) => b[1].volume - a[1].volume);
      $("#excluded").innerHTML = `<div class="ex-list">
        <div class="ex-row ex-head"><span>Volume, ${esc(key)}</span><small>Tokens</small><b>Volume</b></div>
        <div class="ex-row"><span>Counted</span><small>${fmtInt(r.windows[key].tokens)}</small><b>${fmtUsd(r.windows[key].volume)}</b></div>
        ${exRows.length ? exRows.map(([k, b]) => `<div class="ex-row"><span>Left out: ${esc(label(k))}</span><small>${fmtInt(b.tokens)}</small><b>${fmtUsd(b.volume)}</b></div>`).join("") : `<div class="ex-row"><span>Nothing left out</span><small></small><b></b></div>`}
      </div>`;
      $("#excludedNote").innerHTML = `Credibility rules from a measurement of 3,553 launchpad tokens: genuine meme tokens average $49 to $106 per trade, while wash-traded and mispriced tokens show huge volume on a handful of holders. The window follows the stats table (${esc(key)}).`;
    }

    // top tokens
    const top = r.top || [];
    $("#topStatus").textContent = top.length ? `${top.length} tokens · credible volume only` : "";
    $("#topTable tbody").innerHTML = top.length ? top.map((t, i) => `<tr>
        <td class="rank-cell">${i + 1}</td>
        <td>${coinHtml(t)}</td>
        <td class="right">${fmtUsd(t.marketCap)}</td>
        <td class="right">${fmtUsd(t.liquidity)}</td>
        <td class="right">${fmtInt(t.holders)}</td>
        <td class="right">${fmtUsd(t.volume1h)}</td>
        <td class="right"><b>${fmtUsd(t.volume24h)}</b></td>
        <td class="right">${t.change24h == null ? "" : `${t.change24h >= 0 ? "+" : "−"}${Math.abs(t.change24h).toFixed(1)}%`}</td>
        <td class="when"><b>${t.createdAt ? esc(dayLabel(t.createdAt)) : "N/A"}</b><small>${t.createdAt ? `${new Date(t.createdAt * 1000).getUTCFullYear()}, ${esc(hhmm(t.createdAt))}` : ""}</small></td>
        <td>${t.graduated ? `<span class="st st-grad">Graduated</span>` : `<span class="st st-curve">On curve${t.progress != null ? ` ${Math.round(t.progress)}%` : ""}</span>`}</td>
      </tr>`).join("") : `<tr><td colspan="10" class="empty">No token of ${esc(r.label)} passed the volume floor.</td></tr>`;

    // latest graduations
    const g = r.recentGrads || [];
    $("#gradList").innerHTML = g.length ? g.map((t) => `<div class="grad-row">${coinHtml(t)}<small>${t.graduatedAt ? esc(stamp(t.graduatedAt)) : ""}</small><b>${fmtUsd(t.marketCap)}</b></div>`).join("")
      : `<p class="empty pad">No graduation in this range.</p>`;

    // identification / members
    let html = `<p class="method-text">${esc(r.method)}</p>`;
    if (r.members && r.members.length) {
      html += `<p class="method-text">Launches in the range by member:</p><div class="member-list">${r.members.slice(0, 24).map((x) => `<div><span>${esc(x.name)}</span><b>${fmtInt(x.launches)}</b></div>`).join("")}</div>`;
      if (r.members.length > 24) html += `<p class="note">and ${r.members.length - 24} more.</p>`;
    }
    if (r.farms) {
      html += `<p class="method-text">Clone farms: <b>${fmtInt(r.farms.claimers)}</b> fee claimers created ${d.farmMinTokens}+ tokens in the last ${n} days of the range with ${Math.round(d.farmMinGradShare * 100)}%+ of them graduating at once. They account for <b>${fmtInt(r.farms.launches)}</b> of this row's ${fmtInt(r.farms.launchesOfRow)} launches and <b>${fmtInt(r.farms.grads)}</b> of its graduations in those days, so this row's graduation count is mostly farms.</p>`;
    }
    if (r.reported) {
      html += `<p class="method-text">${esc(r.label)}'s own list reports <b>${fmtInt(r.reported.tokensAllTime)}</b> tokens and <b>${fmtInt(r.reported.graduatedAllTime)}</b> graduations in total.</p>`;
    }
    $("#members").innerHTML = html;
  }

  // ---------- chain backdrop ----------
  function lineChart(box, days, values, fmt, color) {
    const W = Math.max(260, box.clientWidth || 360), H = 150;
    const m = { l: 6, r: 6, t: 8, b: 20 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const lo = Math.min(...values), hi = Math.max(...values);
    const pad = (hi - lo) * 0.12 || hi * 0.1 || 1;
    const y0 = Math.max(0, lo - pad), y1 = hi + pad;
    const x = (i) => m.l + (iw * i) / Math.max(1, values.length - 1);
    const y = (v) => m.t + ih - ((v - y0) / (y1 - y0)) * ih;
    const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
    let svg = `<line class="axis" x1="${m.l}" x2="${W - m.r}" y1="${m.t + ih}" y2="${m.t + ih}"/>`;
    svg += `<path class="area" style="fill:${color}" d="M${x(0)},${m.t + ih} L${pts.join(" L")} L${x(values.length - 1)},${m.t + ih} Z"/>`;
    svg += `<path class="line" style="stroke:${color}" d="M${pts.join(" L")}"/>`;
    [0, Math.floor((values.length - 1) / 2), values.length - 1].forEach((i, k) =>
      (svg += `<text class="tick" x="${x(i)}" y="${H - 5}" text-anchor="${k === 0 ? "start" : k === 2 ? "end" : "middle"}">${esc(dayLabel(days[i]))}</text>`));
    svg += `<line class="cross" x1="0" x2="0" y1="${m.t}" y2="${m.t + ih}" visibility="hidden"/><circle class="dot-a" r="4" style="fill:${color}" visibility="hidden"/>`;
    svg += `<rect class="hit" x="${m.l}" y="${m.t}" width="${iw}" height="${ih}" tabindex="0" aria-label="Use the arrow keys to read each day"/>`;
    box.innerHTML = `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img">${svg}</svg><div class="tooltip" role="tooltip"></div>`;
    const svgEl = $("svg", box), tip = $(".tooltip", box), cross = $(".cross", box), dot = $("circle", box), hit = $(".hit", box);
    let cur = values.length - 1;
    const show = (i) => {
      cur = Math.max(0, Math.min(values.length - 1, i));
      cross.setAttribute("x1", x(cur)); cross.setAttribute("x2", x(cur)); cross.setAttribute("visibility", "visible");
      dot.setAttribute("cx", x(cur)); dot.setAttribute("cy", y(values[cur])); dot.setAttribute("visibility", "visible");
      tip.innerHTML = `<div class="tip-head">${esc(dayLabel(days[cur]))} (UTC)</div><div class="tip-row"><span>Value</span><b>${esc(fmt(values[cur]))}</b></div>`;
      tip.classList.add("show");
      placeTip(tip, box, (x(cur) / W) * box.clientWidth, 0);
    };
    const hide = () => { tip.classList.remove("show"); cross.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); };
    hit.addEventListener("mousemove", (e) => { const r = svgEl.getBoundingClientRect(); show(Math.round((((e.clientX - r.left) / r.width) * W - m.l) / iw * (values.length - 1))); });
    hit.addEventListener("mouseleave", hide);
    hit.addEventListener("focus", () => show(cur));
    hit.addEventListener("blur", hide);
    hit.addEventListener("keydown", (e) => { if (e.key === "ArrowLeft") { e.preventDefault(); show(cur - 1); } if (e.key === "ArrowRight") { e.preventDefault(); show(cur + 1); } });
  }
  function renderChain() {
    const c = state.snap.chain, last = c.days.length - 1, label = state.profile.label;
    if (last < 1) {
      $("#chainGrid").innerHTML = `<p class="empty">Birdeye returned no chain metrics for ${esc(label)} in this window.</p>`;
      $("#chainLede").textContent = `Chain-wide trading on ${label}, from Birdeye Data's blockchain metrics.`;
      $("#chainNote").textContent = "";
      return;
    }
    const cells = [
      { id: "cTrades", label: "DEX trades per day", values: c.trades, fmt: fmtInt, color: "var(--s1)" },
      { id: "cTokens", label: "Tokens traded per day", values: c.activeTokens, fmt: fmtInt, color: "var(--s3)" },
      { id: "cStable", label: "Stablecoin market cap", values: c.stablecoinMcap, fmt: fmtUsd, color: "var(--s6)" },
    ];
    $("#chainGrid").innerHTML = cells.map((x) => `<div class="chain-cell"><div class="fig">${x.fmt === fmtUsd ? usdFig(x.values[last]) : numFig(x.values[last])}</div><div class="fig-label">${esc(x.label)} · ${esc(dayLabel(c.days[last]))}</div><div class="chart" id="${x.id}"></div></div>`).join("");
    cells.forEach((x) => lineChart($(`#${x.id}`), c.days, x.values, x.fmt, x.color));
    const avg = (a) => sum(a) / Math.max(1, a.length);
    const t7 = avg(c.trades.slice(-7)), t30 = avg(c.trades.slice(-37, -7));
    $("#chainLede").innerHTML = `Chain-wide trading on ${esc(label)} from Birdeye Data's blockchain metrics.`
      + (t30 > 0 ? ` The last 7 days averaged <b>${fmtNum(t7)}</b> DEX trades a day, ${t7 >= t30 ? "up" : "down"} ${fmtPct(Math.abs(t7 / t30 - 1), 0)} on the 30 days before.` : "");
    $("#chainNote").innerHTML = esc(state.profile.copy?.backdrop_note || "Chain-wide USD volume is not shown: mispriced tokens inflate the dollar figure, so this page sums volume token by token with credibility rules instead.");
  }

  // ---------- method ----------
  function renderMethod() {
    const s = state.snap, d = s.definitions, meta = s.meta, copy = state.profile.copy || {};
    const farms = (copy.farms_method || "").replace("{farmMinTokens}", d.farmMinTokens).replace("{farmMinGradShare}", `${Math.round(d.farmMinGradShare * 100)}%`);
    const items = [
      [state.mode === "saved" ? "Saved snapshot" : "Build", `${state.mode === "saved" ? fullStamp(meta.snapshotAt) : stamp(meta.snapshotAt)}. ${fmtInt(meta.calls)} Birdeye calls, ${fmtInt(meta.computeUnits)} compute units. Closed days are cached on the server, so a rebuild re-reads only today and the rolling windows.`],
      ["Range", `${rangeText()} (UTC), ${nDays()} complete ${nDays() === 1 ? "day" : "days"}${range().includesToday ? ", plus today so far" : ""}. Birdeye's meme list keeps about 30 days of launches, so a range starts at most 30 days back.`],
      ["Launches", "Tokens created on each launchpad per UTC day, from GET /defi/v3/token/meme/list filtered by rail and creation time. The list has no total and stops at 10,000 rows, so busy windows are split until each fits. The busiest rail is counted by locating the last page; the other rails are listed token by token."],
      ["Graduations", "Tokens whose graduated flag is set, counted on the day of their graduation time. Each launchpad sets its own bar for graduation."],
      ["Volume", `Rolling 1h, 24h, 7d and 30d volume of every token of any age launched on the launchpad, read from the same list. Tokens under ${fmtUsd(d.volumeFloor30d)} of 30-day volume are not read. A token's volume is left out when its average trade is above ${fmtUsd(d.maxAvgTrade)}, it has fewer than ${d.minHolders} holders, or it trades more than ${fmtUsd(d.maxPerHolder["24h"])} per holder (24h and 7d; ${fmtUsd(d.maxPerHolder["30d"])} over 30d).`],
      ["Daily volume", `GET /defi/v3/ohlcv with 1D candles (v_usd) for the tokens that carry ${fmtPct(d.ohlcvCoverage, 0)} of each launchpad's credible 30-day volume, at most ${d.ohlcvMaxTokens} per launchpad.`],
      ["Launchpads", copy.launchpads_method || "Birdeye files each token under a rail and often a platform name."],
      farms ? ["Clone farms", farms] : null,
      ["Chain backdrop", "GET /market/v1/blockchain-metrics, 1D: DEX trades, tokens with at least one trade, and stablecoin market cap at the end of each day."],
      ["Not covered", copy.not_covered || "Launchpad fee revenue and buybacks, and trading-terminal attribution."],
    ].filter(Boolean);
    $("#methodGrid").innerHTML = items.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");
  }

  // ---------- controls ----------
  function bindSeg(sel, key, after, cast = (v) => v) {
    const root = $(sel);
    root.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
      if (b.disabled) return;
      state[key] = cast(b.dataset.v);
      root.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      after();
    }));
  }
  function setupWindows() {
    // a window longer than the range would repeat the whole range under a longer label
    const n = nDays();
    $("#windowSeg").querySelectorAll("button").forEach((b) => { b.disabled = Number(b.dataset.v) > n; });
    if (state.window > n) state.window = n >= 7 ? 7 : 1;
    $("#windowSeg").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.v) === state.window)));
  }
  function setupDetailSelect() {
    const opts = rows().slice().sort((a, b) => (vol(b, "30d") || 0) - (vol(a, "30d") || 0) || sum(b.daily.launches) - sum(a.daily.launches));
    if (!rowById(state.pad)) state.pad = opts[0]?.id || null;
    $("#padSelect").innerHTML = opts.map((r) => `<option value="${esc(r.id)}">${esc(r.label)}</option>`).join("");
    $("#padSelect").value = state.pad;
  }

  function renderAll() {
    renderIdentity();
    setupWindows();
    setupDetailSelect();
    renderTop();
    renderDaily();
    renderStats();
    renderLeague();
    renderDetail();
    renderChain();
    renderMethod();
  }

  // ---------- status, notes, errors ----------
  function setStatus(text, kind) {
    $("#statusDot").className = `dot ${kind}`;
    $("#statusText").textContent = text;
  }
  function showError(message) {
    $("#errorBox").textContent = message;
    $("#errorBox").classList.toggle("show", Boolean(message));
  }
  function showNote(html) {
    $("#noteBox").innerHTML = html || "";
    $("#noteBox").hidden = !html;
  }
  function providerNote(providers) {
    const names = (status) => Object.entries(providers || {}).filter(([, v]) => v === status).map(([k]) => PROVIDER_NAMES[k] || k);
    const notes = [];
    for (const [list, why] of [[names("unavailable"), "could not be read"], [names("off"), "is switched off on this server"]]) {
      if (!list.length) continue;
      const one = list.length === 1;
      notes.push(`${esc(list.join(", "))}'s own coin ${one ? "list" : "lists"} ${one ? why : why.replace("is ", "are ")}, so ${one ? "its row is" : "their rows are"} left out and ${one ? "its" : "their"} coins are counted in the row of the rail they launched on.`);
    }
    return notes.join(" ");
  }

  // ---------- live builds: started by a button (POST), polled while the tab is visible ----------
  const fmtLimits = (l) => `up to ${l.maxDays} days, at most ${fmtInt(l.maxCalls)} Birdeye calls per build, ${l.buildsPerHour} builds an hour per visitor and ${l.maxActive} at a time on one server`;
  const WARM_NOTE = "A live build lives in one server instance's memory and moves forward only while this page is open and visible: polling pauses while the tab is hidden, and the build waits with it. On a serverless deploy the build is lost if that instance goes cold or another instance answers; start it again (days already counted may still be cached there).";

  function showLimits(limits) {
    if (!limits) return;
    state.limits = limits;
    $("#capNote").textContent = `Build live is capped: ${fmtLimits(limits)}. A link never starts a build. ${WARM_NOTE}`;
    $("#capNote").hidden = false;
  }

  function renderBuilding(body) {
    const p = body.progress || {};
    const share = p.total ? p.done / p.total : 0;
    const overall = Math.min(0.99, ((p.stageNumber || 1) - 1 + share) / (p.stages || 1));
    $("#buildPanel").hidden = false;
    $("#buildStart").hidden = true;
    $("#buildTitle").textContent = `Building the radar for ${body.input?.from ? `${body.input.from} to ${body.input.to}` : "this range"}`;
    $("#buildBar").style.width = `${Math.round(overall * 100)}%`;
    const cap = p.maxCalls || state.limits?.maxCalls;
    $("#buildText").innerHTML = `Step ${p.stageNumber || 1} of ${p.stages || "?"}: ${esc(p.label || "starting")}${p.total ? ` (${fmtInt(p.done)} of ${fmtInt(p.total)})` : ""}. `
      + `${fmtInt(p.calls)} Birdeye calls so far${cap ? ` (the build stops at ${fmtInt(cap)})` : ""}, ${fmtInt(p.elapsedSeconds)} s. A new range reads every launch, graduation and traded token of the chain, so the first build takes a few minutes; closed days are cached for the next one.`
      + (p.warning ? ` <b>${esc(p.warning)}</b> The build carries on.` : "")
      + ` ${esc(WARM_NOTE)}`;
    setStatus(`Building · ${Math.round(overall * 100)}%`, "loading");
    if (!state.snap) {
      $("#heroLede").textContent = `Counting every launch, graduation and traded token on ${body.profile?.label || "the chain"}, launchpad by launchpad.`;
    }
  }

  /** The server has no build for this range: a link alone never starts one, and a build in memory can be lost. */
  function renderNotStarted(body, query, lost) {
    const input = body.input || {};
    const span = input.from ? `${input.from} to ${input.to}` : "this range";
    state.startQuery = query;
    state.startRange = input.from ? { from: input.from, to: input.to } : null;
    $("#buildPanel").hidden = false;
    $("#buildBar").style.width = "0%";
    $("#buildTitle").textContent = lost ? "The live build was lost" : `Not built yet: ${span}`;
    $("#buildText").innerHTML = lost
      ? `This server no longer has the build for ${esc(span)}. It lived in one server instance's memory, and that instance went cold or another one answered. Start it again to carry on.`
      : `A link does not start a live build. Start one to count every launch, graduation and traded token of ${esc(span)} on ${esc(body.profile?.label || "the chain")}; it takes a few minutes and counts toward your hourly limit.`;
    $("#buildStart").hidden = false;
    setStatus(lost ? "Build lost" : "Not built", "warning");
    if (!state.snap) $("#heroLede").textContent = "Press Start live build, or open the saved preset from the Preset menu.";
  }

  function fillChains(chains) {
    if (!chains || state.bound === "chains") return;
    const sel = $("#chainSelect");
    const current = state.formChain || sel.value;
    sel.innerHTML = chains.map((c) => `<option value="${esc(c.id)}">${esc(c.label)}${c.supported ? "" : " (not supported yet)"}</option>`).join("");
    sel.value = chains.some((c) => c.id === current) ? current : (chains.find((c) => c.supported) || chains[0]).id;
    state.bound = "chains";
  }

  function schedulePoll(query) {
    state.building = true;
    state.pollQuery = query;
    if (document.hidden) { setStatus("Paused while this tab is hidden", "warning"); return; } // resumes on visibilitychange
    state.pollTimer = setTimeout(() => { state.pollTimer = null; load(query); }, 1500);
  }

  /** GET reads what the server has; `start` POSTs the same input to start (or join) the live build. */
  async function load(query, { start = false } = {}) {
    clearTimeout(state.pollTimer);
    state.pollTimer = null;
    state.inFlight = true;
    let res, body;
    try {
      res = start
        ? await fetch("api/radar", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(Object.fromEntries(new URLSearchParams(query))), cache: "no-store" })
        : await fetch(`api/radar?${query}`, { cache: "no-store" });
      body = await res.json().catch(() => ({}));
    } catch (err) {
      showError(`Could not reach the server (${err.message}). Check that the app is running, then reload.`);
      setStatus("Offline", "warning");
      return;
    } finally {
      state.inFlight = false;
    }
    fillChains(body.chains);
    showLimits(body.limits);
    if (body.profile) state.profile = body.profile;
    if (res.status === 202) {
      showError("");
      renderBuilding(body);
      schedulePoll(query);
      return;
    }
    const wasBuilding = state.building;
    state.building = false;
    if (res.status === 409 && body.status === "not_started") {
      showError("");
      renderNotStarted(body, query, wasBuilding);
      return;
    }
    if (!res.ok) {
      $("#buildPanel").hidden = true;
      showError(body.error || `The server answered HTTP ${res.status}.`);
      setStatus(res.status === 503 ? "No API key" : res.status === 429 ? "Limit reached" : "Error", "warning");
      if (!state.snap) $("#heroLede").textContent = "Pick a chain and a range above, or open the preset.";
      return;
    }
    $("#buildPanel").hidden = true;
    showError("");
    state.snap = body.snapshot;
    state.input = body.input;
    state.mode = body.mode;
    if (!state.snap || !Array.isArray(state.snap.rows) || !state.snap.meta?.days?.length) {
      showError("The build finished without data for this range. Try a longer range.");
      setStatus("Empty", "warning");
      return;
    }
    const notes = [];
    if (body.mode === "saved") {
      const at = state.snap.meta.snapshotAt;
      notes.push(`<b>Saved data, not live.</b> This preset shows a snapshot saved on <b>${esc(fullStamp(at))}</b> (${esc(ago(at))}); its numbers do not change.`);
      const overdue = body.refreshDays && Date.now() / 1000 - at > body.refreshDays * 86_400;
      if (overdue) notes.push(`<b>Due for a refresh.</b> The saved numbers are meant to be at most ${esc(String(body.refreshDays))} days old: read them as history, not as this week's ranking.`);
      if (body.note) notes.push(esc(body.note));
      notes.push(`<button type="button" class="link-btn" id="buildPresetBtn">Build it live</button>`);
    }
    const pn = providerNote(state.snap.meta.providers);
    if (pn) notes.push(pn);
    showNote(notes.join(" "));
    $("#buildPresetBtn")?.addEventListener("click", () => {
      const q = new URLSearchParams({ preset: body.input.preset, live: "1" });
      startBuild(q, Inputs.rangeFromDays(body.input.days));
    });
    $("#radar").hidden = false;
    renderAll();
  }

  /** The "Build live" button: put the input in the address bar, then POST it. */
  function startBuild(query, range) {
    const q = query.toString();
    history.replaceState(null, "", `${location.pathname}?${q}`);
    showError("");
    renderBuilding({ input: range || {}, profile: state.profile, progress: { label: "starting on the server", stageNumber: 1, stages: 9, calls: 0, elapsedSeconds: 0 } });
    load(q, { start: true });
  }

  function setupForm(resolved) {
    const { presets, presetId, form } = resolved;
    const sel = $("#presetSelect");
    sel.innerHTML = presets.map((p) => `<option value="${esc(p.id)}">${esc(p.label || p.id)}</option>`).join("") + `<option value="">Custom range</option>`;
    sel.value = presetId || "";
    const b = Inputs.bounds();
    for (const id of ["#fromInput", "#toInput"]) { $(id).min = b.min; $(id).max = b.today; }
    $("#fromInput").value = form.from;
    $("#toInput").value = form.to;
    state.formChain = String(form.chain || "").toLowerCase();
    // the server's answer replaces this with every chain and whether it is supported
    $("#chainSelect").innerHTML = `<option value="${esc(state.formChain)}">${esc(state.formChain)}</option>`;
    $("#rangeHint").textContent = `Earliest start ${b.min}: Birdeye's meme list keeps about 30 days of launches. Solana only for now.`;
    sel.addEventListener("change", () => {
      if (!sel.value) return;
      const url = new URL(location.href);
      url.search = `?preset=${encodeURIComponent(sel.value)}`;
      location.href = url.toString();
    });
    $("#inputForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const from = $("#fromInput").value, to = $("#toInput").value, chain = $("#chainSelect").value;
      try {
        Inputs.validateRange(from, to);
      } catch (err) {
        $("#formError").textContent = err.message;
        return;
      }
      $("#formError").textContent = "";
      sel.value = "";
      startBuild(new URLSearchParams({ chain, from, to }), { from, to });
    });
    $("#buildStart").addEventListener("click", () => {
      if (state.startQuery) startBuild(new URLSearchParams(state.startQuery), state.startRange);
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && state.building && !state.pollTimer && !state.inFlight) load(state.pollQuery);
    });
  }

  async function boot() {
    let resolved;
    try {
      resolved = await Inputs.resolve();
    } catch (err) {
      showError(`Could not read the presets (${err.message}).`);
      setStatus("Error", "warning");
      return;
    }
    setupForm(resolved);
    bindSeg("#metricSeg", "metric", renderDaily);
    bindSeg("#modeSeg", "mode2", renderDaily);
    bindSeg("#grainSeg", "grain", renderDaily);
    bindSeg("#windowSeg", "window", () => { renderStats(); renderDetail(); }, Number);
    $("#padSelect").addEventListener("change", (e) => selectPad(e.target.value, false));
    let t;
    window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(() => { if (state.snap) { renderDaily(); renderChain(); } }, 150); });
    // a page load only reads (GET): the saved snapshot, or a live build the server already has
    await load(resolved.query.toString());
  }
  boot();
})();
