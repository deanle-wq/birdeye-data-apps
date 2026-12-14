"use strict";
// Liquidation map card for any Hyperliquid perp market (input from inputs.js), refreshed every 5 s.
// Split from a single-market liquidation map dashboard: only the map card is kept.
// Auto refresh pauses while the browser tab is hidden and catches up when it is shown again.
const AUTO_REFRESH_MS = 5_000;
const DASH = "—"; // shown instead of $0 while there is no data

const fmtUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const fmtUsd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const fmtCompact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
const fmtNum = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });
const el = (id) => document.getElementById(id);
// Any market: prices from $0.000001 to $100,000 keep about five significant digits.
const fmtPrice = (v) => {
  const n = Number(v || 0);
  const digits = n >= 1000 ? 0 : n >= 1 ? 2 : Math.min(8, 2 - Math.floor(Math.log10(Math.max(n, 1e-12))) + 2);
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: digits })}`;
};
const esc = (v = "") => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let config = null;
let historyKey = null;

let latest = null;
let mode = "bucket";
let hoverBucket = null;
let isRefreshing = false;
let lastFetchAt = 0;
let pollTimer = null;
let priceHistory = [];

const emptyData = { overview: {}, map: [] };

function loadHistory() {
  try { priceHistory = JSON.parse(localStorage.getItem(historyKey) || "[]"); } catch { priceHistory = []; }
}
function saveHistory() {
  try { localStorage.setItem(historyKey, JSON.stringify(priceHistory)); } catch { /* storage blocked: keep it in memory */ }
}

function setStatus(kind, text) {
  el("statusDot").className = `dot ${kind || ""}`;
  el("statusText").textContent = text;
}

function showError(message) {
  const box = el("errorBox");
  box.textContent = message;
  box.classList.toggle("show", Boolean(message));
}

async function fetchAll(bypassCache = false) {
  const query = new URLSearchParams({ symbol: config.symbol });
  if (bypassCache) query.set("refresh", "1");
  const response = await fetch(`api/market?${query}`, { cache: "no-store" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Local market API returned ${response.status}.`);
  return data;
}

function summarizeMap(rows) {
  const longTotal = rows.reduce((sum, row) => sum + Number(row.long_liq_value || 0), 0);
  const shortTotal = rows.reduce((sum, row) => sum + Number(row.short_liq_value || 0), 0);
  const maxBucket = rows.reduce((best, row) => {
    const value = Number(row.long_liq_value || 0) + Number(row.short_liq_value || 0);
    return value > best.value ? { row, value } : best;
  }, { row: null, value: 0 });
  const totalPositions = rows.reduce((sum, row) => sum + Number(row.position_count || 0), 0);
  return { longTotal, shortTotal, maxBucket, totalPositions };
}

function renderDashboardStats(data) {
  const ov = data.overview;
  const has = ov && ov.price != null; // no data yet (missing key, error): dashes, not $0
  const usd0 = (v) => (has ? fmtUsd0.format(v || 0) : DASH);
  const summary = summarizeMap(data.map);
  const totalLiq = summary.longTotal + summary.shortTotal;
  const longPct = totalLiq ? (summary.longTotal / totalLiq) * 100 : 0;
  const shortPct = totalLiq ? (summary.shortTotal / totalLiq) * 100 : 0;
  const peak = summary.maxBucket.row;

  el("marketStats").innerHTML = `
    <article class="stat">
      <span class="label">Mark Price</span>
      <span class="value mono">${has ? fmtPrice(ov.price) : DASH}</span>
      <small>Hyperliquid mark</small>
    </article>
    <article class="stat">
      <span class="label">Open Interest</span>
      <span class="value mono">${usd0(ov.open_interest)}</span>
      <small>${esc(config.name)} notional</small>
    </article>
    <article class="stat">
      <span class="label">Positions</span>
      <span class="value mono">${has ? fmtCompact.format(ov.position_count || 0) : DASH}</span>
      <small>Open position count</small>
    </article>
    <article class="stat">
      <span class="label">Total Map Liq</span>
      <span class="value mono">${usd0(totalLiq)}</span>
      <small>Sum of all buckets</small>
    </article>
    <article class="stat">
      <span class="label">Long / Short Map</span>
      ${totalLiq > 0 ? `<div class="split-meter" style="margin-top: 4px;" title="Share of liquidation-map value by side.">
        <span class="long-share" style="width:${longPct}%; ${longPct <= 0 ? 'display: none;' : ''}">${longPct.toFixed(0)}%</span>
        <span class="short-share" style="width:${shortPct}%; ${shortPct <= 0 ? 'display: none;' : ''}">${shortPct.toFixed(0)}%</span>
      </div>` : `<span class="value mono">${DASH}</span>`}
      <small>Map concentration</small>
    </article>
    <article class="stat">
      <span class="label">Peak Bucket <i class="info-dot" title="Price bucket with the largest single-bucket liquidation value.">i</i></span>
      <span class="value mono" style="font-size: 12px; line-height: 1.3;">${peak ? `${fmtPrice(peak.low_price)}-${fmtPrice(peak.high_price)}` : DASH}</span>
      <small>Highest liq concentration</small>
    </article>
    <article class="stat">
      <span class="label">1D Long Liq</span>
      <span class="value mono pos">${usd0(ov.long_liquidation_1d)}</span>
      <small>Downside liquidations</small>
    </article>
    <article class="stat">
      <span class="label">1D Short Liq</span>
      <span class="value mono neg">${usd0(ov.short_liquidation_1d)}</span>
      <small>Upside liquidations</small>
    </article>
  `;

  // Populate sidebar pressure bars
  const maxSide = Math.max(summary.longTotal, summary.shortTotal, 1);
  const pressureEl = el("pressureBars");
  if (pressureEl) {
    pressureEl.innerHTML = `
      <div class="bar-line"><span>Long liq</span><div class="meter"><i class="long" style="width:${(summary.longTotal / maxSide) * 100}%"></i></div><strong class="mono pos">${usd0(summary.longTotal)}</strong></div>
      <div class="bar-line"><span>Short liq</span><div class="meter"><i class="short" style="width:${(summary.shortTotal / maxSide) * 100}%"></i></div><strong class="mono neg">${usd0(summary.shortTotal)}</strong></div>
      <div class="bar-line"><span>Buckets</span><div class="meter"><i class="long" style="width:${has && data.map.length ? 100 : 0}%"></i></div><strong class="mono">${has ? `${data.map.length} levels` : DASH}</strong></div>
      <div class="bar-line"><span>Positions</span><div class="meter"><i class="short" style="width:${Math.min(100, summary.totalPositions / 40)}%"></i></div><strong class="mono">${has ? fmtCompact.format(summary.totalPositions) : DASH}</strong></div>
    `;
  }
}

function drawHeatmap() {
  if (!latest) return;
  const canvas = el("heatmapCanvas");
  const wrap = el("heatmapWrap");
  const ctx = canvas.getContext("2d");
  const ratio = window.devicePixelRatio || 1;
  const rect = wrap.getBoundingClientRect();
  canvas.width = Math.max(1, Math.floor(rect.width * ratio));
  canvas.height = Math.max(1, Math.floor(rect.height * ratio));
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  const width = rect.width;
  const height = rect.height;
  const rows = latest.map;
  const price = Number(latest.overview.price || 0);
  const pad = { top: 22, right: 110, bottom: 32, left: 90 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#101416";
  ctx.fillRect(0, 0, width, height);

  if (!rows.length) {
    ctx.fillStyle = "#8696a0";
    ctx.font = "12px system-ui";
    ctx.fillText(latest.overview?.price != null ? "No liquidation buckets returned." : "No data.", pad.left, pad.top + 24);
    return;
  }

  const minPrice = Math.min(...rows.map((r) => Number(r.low_price)));
  const maxPrice = Math.max(...rows.map((r) => Number(r.high_price)));
  const valueFor = (row) => mode === "bucket"
    ? Number(row.long_liq_value || 0) + Number(row.short_liq_value || 0)
    : Number(row.cum_long_liq_value || 0) + Number(row.cum_short_liq_value || 0);
  const maxValue = Math.max(...rows.map(valueFor), 1);
  const rowH = plotH / rows.length;

  ctx.strokeStyle = "rgba(134,150,160,.15)";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 5; i += 1) {
    const x = pad.left + (plotW * i) / 5;
    ctx.beginPath();
    ctx.moveTo(x, pad.top);
    ctx.lineTo(x, pad.top + plotH);
    ctx.stroke();
  }

  const displayRows = [...rows].reverse();
  displayRows.forEach((row, index) => {
    const y = pad.top + index * rowH;
    const mid = (Number(row.low_price) + Number(row.high_price)) / 2;
    const longValue = mode === "bucket" ? Number(row.long_liq_value || 0) : Number(row.cum_long_liq_value || 0);
    const shortValue = mode === "bucket" ? Number(row.short_liq_value || 0) : Number(row.cum_short_liq_value || 0);
    const active = hoverBucket === index;

    ctx.fillStyle = index % 2 ? "rgba(255,255,255,.018)" : "rgba(255,255,255,.035)";
    ctx.fillRect(0, y, width, Math.max(1, rowH - 1));
    if (active) {
      ctx.fillStyle = "rgba(255,255,255,.07)";
      ctx.fillRect(0, y, width, Math.max(1, rowH - 1));
    }

    const longW = (longValue / maxValue) * plotW;
    const shortW = (shortValue / maxValue) * plotW;
    const gradLong = ctx.createLinearGradient(pad.left, 0, pad.left + longW, 0);
    gradLong.addColorStop(0, "rgba(0,255,163,.06)");
    gradLong.addColorStop(1, "rgba(0,255,163,.9)");
    const gradShort = ctx.createLinearGradient(pad.left, 0, pad.left + shortW, 0);
    gradShort.addColorStop(0, "rgba(235,87,87,.06)");
    gradShort.addColorStop(1, "rgba(235,87,87,.9)");
    if (longW > 0) {
      ctx.fillStyle = gradLong;
      ctx.fillRect(pad.left, y + 2, longW, Math.max(2, rowH - 4));
    }
    if (shortW > 0) {
      ctx.fillStyle = gradShort;
      ctx.fillRect(pad.left, y + 2, shortW, Math.max(2, rowH - 4));
    }

    ctx.fillStyle = "#8696a0";
    ctx.font = "10px ui-monospace, SF Mono, Menlo, monospace";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    if (rowH > 10 || index % 2 === 0) ctx.fillText(fmtPrice(mid), pad.left - 10, y + rowH / 2);

    if (longValue || shortValue) {
      ctx.textAlign = "left";
      ctx.fillStyle = longValue ? "#00ffa3" : "#eb5757";
      ctx.fillText(fmtUsd0.format(Math.max(longValue, shortValue)), pad.left + Math.max(longW, shortW) + 8, y + rowH / 2);
    }
  });

  // Draw historical winding price line
  if (priceHistory.length > 1) {
    ctx.beginPath();
    ctx.strokeStyle = "rgba(242, 201, 76, 0.8)"; // Winding yellow line
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    for (let i = 0; i < priceHistory.length; i++) {
      const hp = priceHistory[i];
      const x = pad.left + (i / (priceHistory.length - 1)) * plotW;
      const y = pad.top + ((maxPrice - hp) / (maxPrice - minPrice)) * plotH;
      if (i === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();

    // Draw a glowing indicator dot at the latest price point (right edge)
    const currentHP = priceHistory[priceHistory.length - 1];
    const lastX = pad.left + plotW;
    const lastY = pad.top + ((maxPrice - currentHP) / (maxPrice - minPrice)) * plotH;

    ctx.beginPath();
    ctx.fillStyle = "#f2c94c";
    ctx.arc(lastX, lastY, 4, 0, 2 * Math.PI);
    ctx.fill();
  }

  const priceY = pad.top + ((maxPrice - price) / (maxPrice - minPrice)) * plotH;
  if (Number.isFinite(priceY) && priceY >= pad.top && priceY <= pad.top + plotH) {
    const labelText = ` Mark: ${fmtPrice(price)} `;
    ctx.font = "bold 11px ui-monospace, SF Mono, Menlo, monospace";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const textWidth = ctx.measureText(labelText).width;

    // badge dimensions
    const badgeW = textWidth + 10;
    const badgeH = 18;
    const badgeX = width - badgeW - 10; // 10px margin from the right edge
    const badgeY = priceY - badgeH / 2;

    // Draw solid price badge (TradingView style)
    ctx.fillStyle = "#f2c94c";
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") {
      ctx.roundRect(badgeX, badgeY, badgeW, badgeH, 4);
    } else {
      ctx.rect(badgeX, badgeY, badgeW, badgeH); // fallback
    }
    ctx.fill();

    // Draw badge text
    ctx.fillStyle = "#090b0c";
    ctx.fillText(labelText, badgeX + 5, priceY);
  }

  ctx.fillStyle = "#57656e";
  ctx.font = "10px system-ui";
  ctx.textAlign = "left";
  ctx.fillText("Price bucket", 12, 15);
  ctx.textAlign = "right";
  ctx.fillText(mode === "bucket" ? "Bucket liquidation value" : "Cumulative liquidation value", width - 12, 15);
  el("bucketCount").textContent = `${rows.length} buckets · ${mode}`;
}

function render(data, source = "live") {
  latest = data;

  // Update price history on live ticks
  if (source === "live" && data && data.overview && data.overview.price) {
    const currentPrice = Number(data.overview.price);
    if (currentPrice > 0) {
      priceHistory.push(currentPrice);
      if (priceHistory.length > 100) priceHistory.shift();
      saveHistory();
    }
  }

  renderDashboardStats(data);
  drawHeatmap();
  el("liveChip").hidden = source !== "live";
  el("lastUpdated").textContent = source === "live" ? `${source} · ${new Date().toLocaleTimeString()}` : "Waiting for data";
}

async function refresh({ auto = false } = {}) {
  if (isRefreshing) return;
  isRefreshing = true;
  try {
    setStatus("", auto ? "Auto refresh" : "Loading");
    showError("");
    lastFetchAt = Date.now();
    const data = await fetchAll(!auto);
    render(data, "live");
    setStatus("ok", `Live · ${new Date().toLocaleTimeString()} · 5s auto`);
  } catch (error) {
    if (!latest) render(emptyData, "waiting");
    el("liveChip").hidden = true; // the data on screen (if any) is no longer live
    setStatus("bad", "Unavailable");
    showError(error.message || "Unable to load live data.");
  } finally {
    isRefreshing = false;
  }
}

el("reloadBtn").addEventListener("click", () => refresh());
el("modeSeg").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-mode]");
  if (!button) return;
  mode = button.dataset.mode;
  document.querySelectorAll("#modeSeg button").forEach((btn) => btn.classList.toggle("active", btn === button));
  drawHeatmap();
});
el("heatmapWrap").addEventListener("mousemove", (event) => {
  if (!latest?.map?.length) return;
  const rect = el("heatmapWrap").getBoundingClientRect();
  const padTop = 22;
  const padBottom = 32;
  const plotH = rect.height - padTop - padBottom;
  const y = event.clientY - rect.top;
  const next = Math.floor(((y - padTop) / plotH) * latest.map.length);
  const nextBucket = next >= 0 && next < latest.map.length ? latest.map.length - 1 - next : null;
  const tip = el("tooltip");
  if (nextBucket === null) {
    if (hoverBucket !== null) drawHeatmap();
    hoverBucket = null;
    tip.style.display = "none";
    return;
  }
  const shouldRedraw = hoverBucket !== nextBucket;
  hoverBucket = nextBucket;
  const row = latest.map[hoverBucket];

  const hasLongLiq = (row.long_liq_value || 0) > 0;
  const hasShortLiq = (row.short_liq_value || 0) > 0;

  tip.innerHTML = `
    <strong>${fmtPrice(row.low_price)} - ${fmtPrice(row.high_price)}</strong>
    <span><em>Positions</em><b class="mono">${fmtNum.format(row.position_count || 0)}</b></span>
    ${hasLongLiq ? `
      <span><em>Long liq</em><b class="mono pos">${fmtUsd0.format(row.long_liq_value)}</b></span>
      <span><em>Cum long</em><b class="mono pos">${fmtUsd0.format(row.cum_long_liq_value || 0)}</b></span>
    ` : ''}
    ${hasShortLiq ? `
      <span><em>Short liq</em><b class="mono neg">${fmtUsd0.format(row.short_liq_value)}</b></span>
      <span><em>Cum short</em><b class="mono neg">${fmtUsd0.format(row.cum_short_liq_value || 0)}</b></span>
    ` : ''}
  `;
  tip.style.display = "block";
  tip.style.left = `${Math.min(rect.width - 230, Math.max(8, event.clientX - rect.left + 14))}px`;
  tip.style.top = `${Math.min(rect.height - 180, Math.max(8, event.clientY - rect.top + 14))}px`;
  if (shouldRedraw) drawHeatmap();
});
el("heatmapWrap").addEventListener("mouseleave", () => {
  hoverBucket = null;
  el("tooltip").style.display = "none";
  drawHeatmap();
});
window.addEventListener("resize", drawHeatmap);

function bindPicker(presets) {
  const select = el("presetSelect");
  select.innerHTML = presets.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join("") + '<option value="">Other market…</option>';
  select.value = config?.presetId || "";
  el("marketInput").value = config && !config.presetId ? config.symbol : "";
  select.addEventListener("change", () => { if (select.value) location.search = `?preset=${encodeURIComponent(select.value)}`; else el("marketInput").focus(); });
  el("marketForm").addEventListener("submit", (event) => {
    event.preventDefault();
    try { location.search = `?market=${encodeURIComponent(Inputs.validate(el("marketInput").value))}`; } catch (problem) { el("marketError").textContent = problem.message; }
  });
}

function renderIdentity() {
  document.title = `${config.name} Liquidation Map · Birdeye Data`;
  el("pageMarket").textContent = config.symbol;
  el("cardTitle").textContent = config.pair;
  el("assetSymbol").textContent = config.symbol;
  el("assetMark").textContent = config.mark;
  el("marketNote").textContent = config.note || "";
}

(async () => {
  let resolved;
  try { resolved = await Inputs.resolve(); } catch (error) { showError(`Could not load presets: ${error.message}`); return; }
  document.body.classList.toggle("embed", resolved.embed);
  config = resolved.config;
  if (resolved.error) {
    config = { symbol: resolved.raw, presetId: null };
    bindPicker(resolved.presets);
    setStatus("bad", "Invalid market");
    el("cardTitle").textContent = "Market not recognised";
    showError(resolved.error);
    return;
  }
  bindPicker(resolved.presets);
  historyKey = `liq-card:${config.symbol}:price-history`;
  loadHistory();
  renderIdentity();
  refresh();
  startPolling();
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { stopPolling(); setStatus("", "Paused while this tab is hidden"); return; }
    if (Date.now() - lastFetchAt >= AUTO_REFRESH_MS) refresh({ auto: true });
    else if (!el("liveChip").hidden) setStatus("ok", "Live · 5s auto");
    startPolling();
  });
})();

// Auto refresh runs only while the page is visible: a hidden browser tab makes no API calls.
function startPolling() {
  if (pollTimer || document.hidden) return;
  pollTimer = setInterval(() => { if (!document.hidden) refresh({ auto: true }); }, AUTO_REFRESH_MS);
}
function stopPolling() {
  clearInterval(pollTimer);
  pollTimer = null;
}
