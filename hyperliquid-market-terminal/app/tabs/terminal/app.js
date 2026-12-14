"use strict";
// Inputs (market symbol, preset) come from inputs.js; all data comes from this app's /api routes.
const FIVE_MINUTES = 300_000;
const CHART_RANGE_STEPS = 1000;
const MIN_VISIBLE_CANDLES = 12;
const MAX_CHART_Y_ZOOM = 12;
const CHART_Y_DRAG_DISTANCE = 180;
const CHART_RIGHT_GAP_MIN = 24;
const CHART_RIGHT_GAP_MAX = 56;
const CHART_CURSOR_DEFAULT =
  "Move across the chart to inspect a 5m candle. Drag the right price scale vertically to zoom.";
const state = {
  config: null,
  data: null,
  mapMode: "bucket",
  side: "all",
  sort: "notional", // the table holds the 50 largest positions by value (api/market.mjs)
  visible: 50,
  traderTimeframe: "1d",
  traderLoading: false,
  traderCapturedAt: null,
  refreshing: false,
  chartRange: "24h",
  chartRefreshing: false,
  chartLastCheck: 0,
  chartCandleLive: false,
  chartMapLive: false,
  chartPositions: [],
  chartTimer: null,
  chartGeometry: null,
  chartHover: null,
  chartWindowStart: 0,
  chartWindowEnd: 1,
  chartDrawFrame: null,
  chartPan: null,
  chartYZoom: 1,
  chartYCenter: null,
  chartYDrag: null,
  previousPositionMap: null,
  newPositionIds: new Set(),
  recentLiquidations: [],
};
const $ = (id) => document.getElementById(id);
const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});
const usd0 = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});
const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 2,
});
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });
const pct = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ],
  );
const shortWallet = (value) =>
  value ? `${value.slice(0, 6)}...${value.slice(-4)}` : "N/A";
const finite = (value) => Number.isFinite(Number(value));
const valueOf = (value, fallback = 0) =>
  finite(value) ? Number(value) : fallback;
const formatPrice = (value) =>
  !finite(value)
    ? "N/A"
    : Number(value) >= 100
      ? usd0.format(value)
      : Number(value) >= 1
        ? usd.format(value)
        : `$${Number(value).toLocaleString("en-US", { maximumSignificantDigits: 6 })}`;
const formatUsd = (value) => (finite(value) ? usd0.format(value) : "N/A");
const formatCompact = (value) =>
  finite(value) ? `$${compact.format(value)}` : "N/A";
const formatDate = (value) =>
  value
    ? new Date(value).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "medium",
      })
    : "Unavailable";

function setStatus(kind, label) {
  const node = $("sourceStatus");
  node.className = `source-status ${kind || ""}`;
  node.querySelector("span").textContent = label;
}
function estimateLiquidation(position) {
  const size = valueOf(position.size),
    entry = valueOf(position.entry_price),
    margin = valueOf(position.margin_used);
  if (!size || !entry || !margin) return null;
  return size > 0
    ? Math.max(0, entry - margin / Math.abs(size))
    : entry + margin / Math.abs(size);
}
function deriveMap(positions, mark) {
  const points = (positions || [])
    .map((position) => ({ position, price: estimateLiquidation(position) }))
    .filter((item) => finite(item.price) && item.price > 0);
  if (!points.length) return [];
  const prices = points.map((item) => item.price),
    min = Math.min(...prices),
    max = Math.max(...prices);
  const span = Math.max(max - min, mark * 0.16, 1),
    step = span / 18;
  const rows = Array.from({ length: 18 }, (_, index) => ({
    low_price: min + index * step,
    high_price: min + (index + 1) * step,
    position_count: 0,
    long_liq_value: 0,
    short_liq_value: 0,
    cum_long_liq_value: 0,
    cum_short_liq_value: 0,
  }));
  points.forEach(({ position, price }) => {
    const index = Math.min(
      rows.length - 1,
      Math.max(0, Math.floor((price - min) / step)),
    );
    const row = rows[index],
      notional = valueOf(
        position.position_value,
        Math.abs(valueOf(position.size)) * mark,
      );
    row.position_count += 1;
    if (valueOf(position.size) >= 0) row.long_liq_value += notional;
    else row.short_liq_value += notional;
  });
  let longCum = 0,
    shortCum = 0;
  rows.forEach((row) => {
    longCum += row.long_liq_value;
    row.cum_long_liq_value = longCum;
  });
  [...rows].reverse().forEach((row) => {
    shortCum += row.short_liq_value;
    row.cum_short_liq_value = shortCum;
  });
  return rows;
}
function normalizedData(payload) {
  const overview = payload.overview || {},
    positions = Array.isArray(payload.positions) ? payload.positions : [];
  let map = Array.isArray(payload.liquidation_map)
    ? payload.liquidation_map
    : [];
  let mapMode = payload.methodology?.map_mode || "provider";
  if (!map.length) {
    map = deriveMap(positions, valueOf(overview.price));
    mapMode = "derived";
  }
  return {
    ...payload,
    overview,
    positions,
    traders_by_timeframe:
      payload.traders_by_timeframe &&
      typeof payload.traders_by_timeframe === "object"
        ? payload.traders_by_timeframe
        : { "1d": Array.isArray(payload.wallets) ? payload.wallets : [] },
    liquidation_map: normalizeLevels(map, mapMode),
    methodology: { ...(payload.methodology || {}), map_mode: mapMode },
  };
}
function normalizeLevels(rows, mode = "provider") {
  const levels = (rows || [])
    .map((row) => ({
      low_price: valueOf(row.low_price),
      high_price: valueOf(row.high_price),
      long_liq_value: valueOf(row.long_liq_value),
      short_liq_value: valueOf(row.short_liq_value),
      position_count: valueOf(row.position_count),
      cum_long_liq_value:
        row.cum_long_liq_value == null
          ? null
          : valueOf(row.cum_long_liq_value),
      cum_short_liq_value:
        row.cum_short_liq_value == null
          ? null
          : valueOf(row.cum_short_liq_value),
    }))
    .sort((a, b) => a.low_price - b.low_price);
  if (!levels.length) return levels;
  if (levels.some((row) => row.cum_long_liq_value == null)) {
    let cumulative = 0;
    const ordered = mode === "provider" ? [...levels].reverse() : levels;
    ordered.forEach((row) => {
      cumulative += row.long_liq_value;
      row.cum_long_liq_value = cumulative;
    });
  }
  if (levels.some((row) => row.cum_short_liq_value == null)) {
    let cumulative = 0;
    const ordered = mode === "provider" ? levels : [...levels].reverse();
    ordered.forEach((row) => {
      cumulative += row.short_liq_value;
      row.cum_short_liq_value = cumulative;
    });
  }
  return levels;
}
function renderIdentity() {
  const c = state.config,
    o = state.data.overview;
  document.title = `${c.symbol} Perps Intelligence | Birdeye Data`;
  document.querySelector('meta[name="description"]').content = c.description;
  const logo = $("assetLogo"),
    fallback = $("assetFallback");
  fallback.textContent = c.mark;
  if (c.logo) {
    logo.onload = () => {
      logo.hidden = false;
      fallback.hidden = true;
    };
    logo.onerror = () => {
      logo.hidden = true;
      fallback.hidden = false;
    };
    logo.src = c.logo;
  }
  $("pageTitle").textContent = `${c.name} perps intelligence`;
  $("heroDescription").textContent = c.description;
  $("heroPrice").textContent = formatPrice(o.price);
  $("marketName").textContent = c.market;
  $("sourceMarket").textContent = c.market;
}
function renderMetrics() {
  const o = state.data.overview,
    summary = summarizeMap(state.data.liquidation_map);
  const metrics = [
    ["Open interest", formatCompact(o.open_interest), "USD notional"],
    [
      "Open positions",
      compact.format(valueOf(o.position_count)),
      "Venue-wide count",
    ],
    [
      "Mapped exposure",
      formatCompact(summary.long + summary.short),
      `${state.data.liquidation_map.length} price buckets`,
    ],
    [
      "Mapped positions",
      compact.format(summary.positions),
      "Positions in current map",
    ],
    ["Long map", formatCompact(summary.long), "Below-mark risk"],
    ["Short map", formatCompact(summary.short), "Above-mark risk"],
    [
      "1D long liquidations",
      formatCompact(o.long_liquidation_1d),
      "Downside forced closes",
    ],
    [
      "1D short liquidations",
      formatCompact(o.short_liquidation_1d),
      "Upside forced closes",
    ],
  ];
  $("metricGrid").innerHTML = metrics
    .map(
      ([label, val, note]) =>
        `<div class="metric"><span>${esc(label)}</span><strong>${esc(val)}</strong><small>${esc(note)}</small></div>`,
    )
    .join("");
}
function chartRows() {
  const candles = state.data.market_history?.candles || [];
  if (!candles.length) return [];
  const cutoff =
    candles[candles.length - 1].timestamp -
    (state.chartRange === "6h" ? 6 * 3600 : 24 * 3600);
  return candles.filter((row) => row.timestamp >= cutoff);
}
function chartWindow(rows) {
  if (!rows.length) return { rows: [], startIndex: 0, endIndex: 0 };
  const lastIndex = rows.length - 1,
    startIndex = Math.max(
      0,
      Math.min(lastIndex, Math.floor(state.chartWindowStart * lastIndex)),
    ),
    endIndex = Math.max(
      startIndex,
      Math.min(lastIndex, Math.ceil(state.chartWindowEnd * lastIndex)),
    );
  return {
    rows: rows.slice(startIndex, endIndex + 1),
    startIndex,
    endIndex,
  };
}
function minimumChartWindow(rows) {
  if (rows.length <= 1) return 1;
  return Math.min(
    1,
    (Math.min(MIN_VISIBLE_CANDLES, rows.length) - 1) / (rows.length - 1),
  );
}
function clearChartInspection() {
  state.chartHover = null;
  $("chartTooltip").hidden = true;
  $("chartCursor").textContent = CHART_CURSOR_DEFAULT;
}
function queueChartDraw() {
  if (state.chartDrawFrame) cancelAnimationFrame(state.chartDrawFrame);
  state.chartDrawFrame = requestAnimationFrame(() => {
    state.chartDrawFrame = null;
    drawMarketChart();
  });
}
function setChartWindow(start, end, anchor = "window") {
  const rows = chartRows();
  if (!rows.length) return;
  const minSpan = minimumChartWindow(rows);
  let nextStart = Math.max(0, Math.min(1, valueOf(start))),
    nextEnd = Math.max(0, Math.min(1, valueOf(end, 1)));
  if (anchor === "start") nextStart = Math.min(nextStart, nextEnd - minSpan);
  else if (anchor === "end") nextEnd = Math.max(nextEnd, nextStart + minSpan);
  else if (nextEnd - nextStart < minSpan) nextEnd = nextStart + minSpan;
  if (nextEnd > 1) {
    nextStart -= nextEnd - 1;
    nextEnd = 1;
  }
  if (nextStart < 0) {
    nextEnd -= nextStart;
    nextStart = 0;
  }
  state.chartWindowStart = Math.max(0, Math.min(1 - minSpan, nextStart));
  state.chartWindowEnd = Math.min(1, Math.max(minSpan, nextEnd));
  clearChartInspection();
  queueChartDraw();
}
function resetChartWindow() {
  state.chartWindowStart = 0;
  state.chartWindowEnd = 1;
  state.chartYZoom = 1;
  state.chartYCenter = null;
  clearChartInspection();
  queueChartDraw();
}
function formatWindowTime(timestamp) {
  return new Date(timestamp * 1000).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
function formatWindowDuration(start, end) {
  const minutes = Math.max(5, Math.round((end - start) / 60));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60),
    remaining = minutes % 60;
  return remaining ? `${hours}h ${remaining}m` : `${hours}h`;
}
function drawChartNavigator(rows) {
  const canvas = $("chartNavigatorCanvas"),
    rect = canvas.getBoundingClientRect(),
    ratio = Math.min(window.devicePixelRatio || 1, 2),
    width = Math.max(240, rect.width),
    height = Math.max(40, rect.height),
    ctx = canvas.getContext("2d");
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#080a0b";
  ctx.fillRect(0, 0, width, height);
  if (rows.length < 2) return;
  const prices = rows.flatMap((row) => [valueOf(row.low), valueOf(row.high)]),
    low = Math.min(...prices),
    high = Math.max(...prices),
    span = Math.max(high - low, 0.000001),
    x = (index) => (index / (rows.length - 1)) * width,
    y = (price) => 4 + ((high - price) / span) * (height - 8),
    area = ctx.createLinearGradient(0, 0, 0, height);
  ctx.strokeStyle = "rgba(255,255,255,.08)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, Math.round(height / 2) + 0.5);
  ctx.lineTo(width, Math.round(height / 2) + 0.5);
  ctx.stroke();
  ctx.beginPath();
  rows.forEach((row, index) => {
    const pointX = x(index),
      pointY = y(valueOf(row.close));
    if (index) ctx.lineTo(pointX, pointY);
    else ctx.moveTo(pointX, pointY);
  });
  ctx.lineTo(width, height);
  ctx.lineTo(0, height);
  ctx.closePath();
  area.addColorStop(0, "rgba(0,255,163,.18)");
  area.addColorStop(1, "rgba(0,255,163,.01)");
  ctx.fillStyle = area;
  ctx.fill();
  ctx.beginPath();
  rows.forEach((row, index) => {
    const pointX = x(index),
      pointY = y(valueOf(row.close));
    if (index) ctx.lineTo(pointX, pointY);
    else ctx.moveTo(pointX, pointY);
  });
  ctx.strokeStyle = "#70ffcb";
  ctx.lineWidth = 1.25;
  ctx.stroke();
}
function updateChartNavigator(baseRows, windowRows) {
  const label = $("chartWindowLabel"),
    startLabel = $("chartWindowStart"),
    endLabel = $("chartWindowEnd"),
    reset = $("chartZoomReset"),
    track = $("chartNavigatorTrack"),
    selection = $("chartNavigatorSelection"),
    startInput = $("chartZoomStart"),
    endInput = $("chartZoomEnd");
  drawChartNavigator(baseRows);
  if (!baseRows.length || !windowRows.rows.length) {
    label.textContent = "Range unavailable";
    startLabel.textContent = "-";
    endLabel.textContent = "-";
    reset.disabled = true;
    return;
  }
  const startRow = windowRows.rows[0],
    endRow = windowRows.rows.at(-1),
    horizontalFull =
      state.chartWindowStart <= 0.0001 && state.chartWindowEnd >= 0.9999,
    verticalFull = state.chartYZoom <= 1.0001,
    startPercent = `${state.chartWindowStart * 100}%`,
    endPercent = `${state.chartWindowEnd * 100}%`,
    startText = formatWindowTime(startRow.timestamp),
    endText = formatWindowTime(endRow.timestamp);
  track.style.setProperty("--zoom-start", startPercent);
  track.style.setProperty("--zoom-end", endPercent);
  startInput.value = String(
    Math.round(state.chartWindowStart * CHART_RANGE_STEPS),
  );
  endInput.value = String(Math.round(state.chartWindowEnd * CHART_RANGE_STEPS));
  startInput.setAttribute("aria-valuetext", startText);
  endInput.setAttribute("aria-valuetext", endText);
  selection.classList.toggle("is-full", horizontalFull);
  selection.setAttribute(
    "aria-label",
    `Visible chart window from ${startText} to ${endText}`,
  );
  reset.disabled = horizontalFull && verticalFull;
  const rangeLabel = horizontalFull
      ? `Full ${state.chartRange.toUpperCase()}`
      : formatWindowDuration(startRow.timestamp, endRow.timestamp),
    zoomLabel = verticalFull ? "" : ` (Y ${state.chartYZoom.toFixed(1)}x)`;
  label.textContent = `${rangeLabel} · ${windowRows.rows.length} candles${zoomLabel}`;
  startLabel.textContent = startText;
  endLabel.textContent = endText;
  $("chartNavigatorCanvas").setAttribute(
    "aria-label",
    `${state.chartRange.toUpperCase()} price overview from ${formatWindowTime(baseRows[0].timestamp)} to ${formatWindowTime(baseRows.at(-1).timestamp)}`,
  );
  $("chartPriceZoomHandle").setAttribute(
    "aria-valuenow",
    state.chartYZoom.toFixed(2),
  );
  $("chartPriceZoomHandle").setAttribute(
    "aria-valuetext",
    `${state.chartYZoom.toFixed(1)}x vertical zoom`,
  );
}
function mapSnapshot(timestamp, rows, mode) {
  return {
    timestamp: Math.floor(valueOf(timestamp) / 300) * 300,
    mode,
    levels: normalizeLevels(rows, mode),
  };
}
function ensureHeatmapBaseline() {
  const history = state.data.market_history || (state.data.market_history = {});
  if (!Array.isArray(history.heatmap_snapshots)) history.heatmap_snapshots = [];
  if (!history.heatmap_snapshots.length && state.data.liquidation_map.length) {
    history.heatmap_snapshots.push(
      mapSnapshot(
        new Date(state.data.fetched_at).getTime() / 1000,
        state.data.liquidation_map,
        state.data.methodology?.map_mode || "provider",
      ),
    );
  }
}
function heatColor(intensity) {
  const value = Math.max(0, Math.min(1, intensity));
  if (value < 0.55) {
    const mix = value / 0.55;
    return `rgba(${Math.round(47 - 11 * mix)},${Math.round(8 + 126 * mix)},${Math.round(74 + 66 * mix)},${0.22 + value * 0.58})`;
  }
  const mix = (value - 0.55) / 0.45;
  return `rgba(${Math.round(36 + 211 * mix)},${Math.round(134 + 105 * mix)},${Math.round(140 - 76 * mix)},${0.62 + value * 0.34})`;
}
function summarizeMap(rows) {
  return (rows || []).reduce(
    (out, row) => {
      const long = valueOf(row.long_liq_value),
        short = valueOf(row.short_liq_value),
        total = long + short;
      out.long += long;
      out.short += short;
      out.positions += valueOf(row.position_count);
      if (total > out.peakValue) {
        out.peakValue = total;
        out.peak = row;
      }
      return out;
    },
    { long: 0, short: 0, positions: 0, peak: null, peakValue: 0 },
  );
}
function drawMarketChart() {
  const canvas = $("marketChart"),
    baseRows = chartRows(),
    windowRows = chartWindow(baseRows),
    rows = windowRows.rows,
    snapshots = state.data.market_history?.heatmap_snapshots || [],
    summary = summarizeMap(state.data.liquidation_map),
    rect = canvas.getBoundingClientRect(),
    ratio = Math.min(window.devicePixelRatio || 1, 2),
    width = Math.max(320, rect.width),
    height = Math.max(430, rect.height),
    ctx = canvas.getContext("2d");
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  if (!rows.length) {
    ctx.fillStyle = "#a3a3a3";
    ctx.font = '13px "Geist Mono", monospace';
    ctx.fillText("Historical series unavailable", 24, 42);
    state.chartGeometry = null;
    updateChartNavigator(baseRows, windowRows);
    return;
  }
  const pad = { top: 22, right: 74, bottom: 30, left: 42 },
    plotWidth = width - pad.left - pad.right,
    rightGap = Math.max(
      CHART_RIGHT_GAP_MIN,
      Math.min(CHART_RIGHT_GAP_MAX, plotWidth * 0.04),
    ),
    dataWidth = plotWidth - rightGap,
    dataRight = pad.left + dataWidth,
    priceHeight = height - pad.top - pad.bottom,
    lows = rows.map((row) => valueOf(row.low)),
    highs = rows.map((row) => valueOf(row.high)),
    mark = valueOf(state.data.overview.price, valueOf(rows.at(-1)?.close)),
    basePriceMin = Math.min(...lows, mark * 0.65),
    basePriceMax = Math.max(...highs, mark * 1.35),
    basePriceSpan = Math.max(basePriceMax - basePriceMin, 0.000001),
    verticalZoom = Math.max(1, Math.min(MAX_CHART_Y_ZOOM, state.chartYZoom)),
    visiblePriceSpan = basePriceSpan / verticalZoom,
    defaultCenter = (basePriceMin + basePriceMax) / 2,
    preferredCenter = finite(state.chartYCenter)
      ? valueOf(state.chartYCenter)
      : defaultCenter;
  let priceMin = preferredCenter - visiblePriceSpan / 2,
    priceMax = preferredCenter + visiblePriceSpan / 2;
  if (priceMin < basePriceMin) {
    priceMax += basePriceMin - priceMin;
    priceMin = basePriceMin;
  }
  if (priceMax > basePriceMax) {
    priceMin -= priceMax - basePriceMax;
    priceMax = basePriceMax;
  }
  const intensityValue = (level) =>
      state.mapMode === "cumulative"
        ? valueOf(level.cum_long_liq_value) +
          valueOf(level.cum_short_liq_value)
        : valueOf(level.long_liq_value) + valueOf(level.short_liq_value),
    heatMax = Math.max(
      1,
      ...snapshots.flatMap((snapshot) =>
        (snapshot.levels || []).map(intensityValue),
      ),
    ),
    step = dataWidth / rows.length,
    candleWidth = Math.max(1, Math.min(7, step * 0.64)),
    yPrice = (price) =>
      pad.top + ((priceMax - price) / (priceMax - priceMin)) * priceHeight;

  ctx.fillStyle = "#21052f";
  ctx.fillRect(pad.left, pad.top, plotWidth, priceHeight);
  const sortedSnapshots = [...snapshots].sort(
      (a, b) => a.timestamp - b.timestamp,
    ),
    earliest = sortedSnapshots[0],
    snapshotAt = (timestamp) => {
      let selected = earliest;
      for (const snapshot of sortedSnapshots) {
        if (snapshot.timestamp > timestamp) break;
        selected = snapshot;
      }
      return selected;
    };
  rows.forEach((row, index) => {
    const snapshot = snapshotAt(row.timestamp);
    (snapshot?.levels || []).forEach((level) => {
      const total = intensityValue(level);
      if (!total || level.high_price < priceMin || level.low_price > priceMax)
        return;
      const upper =
          pad.top +
          ((priceMax - Math.min(priceMax, level.high_price)) /
            (priceMax - priceMin)) *
            priceHeight,
        lower =
          pad.top +
          ((priceMax - Math.max(priceMin, level.low_price)) /
            (priceMax - priceMin)) *
            priceHeight,
        intensity = Math.pow(total / heatMax, 0.72);
      ctx.fillStyle = heatColor(intensity);
      ctx.fillRect(
        pad.left + index * step,
        upper,
        Math.max(1.2, step + 0.5),
        Math.max(2, lower - upper),
      );
    });
  });
  if (state.chartHover?.level) {
    const level = state.chartHover.level,
      upper = yPrice(Math.min(priceMax, level.high_price)),
      lower = yPrice(Math.max(priceMin, level.low_price));
    ctx.fillStyle = "rgba(255,255,255,.08)";
    ctx.fillRect(pad.left, upper, plotWidth, Math.max(2, lower - upper));
    ctx.strokeStyle = "rgba(255,255,255,.42)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.left, upper + 0.5);
    ctx.lineTo(width - pad.right, upper + 0.5);
    ctx.moveTo(pad.left, lower + 0.5);
    ctx.lineTo(width - pad.right, lower + 0.5);
    ctx.stroke();
  }
  const gradient = ctx.createLinearGradient(0, pad.top + priceHeight, 0, pad.top);
  gradient.addColorStop(0, "#3b0a57");
  gradient.addColorStop(0.55, "#24868e");
  gradient.addColorStop(1, "#f7ef40");
  ctx.fillStyle = gradient;
  ctx.fillRect(12, pad.top, 10, priceHeight);
  ctx.font = '10px "Geist Mono", monospace';
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  for (let index = 0; index <= 4; index += 1) {
    const y = pad.top + (priceHeight / 4) * index,
      price = priceMax - ((priceMax - priceMin) / 4) * index;
    ctx.strokeStyle = "rgba(255,255,255,.10)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.left, y + 0.5);
    ctx.lineTo(width - pad.right, y + 0.5);
    ctx.stroke();
    ctx.fillStyle = "#737373";
    ctx.fillText(formatPrice(price), width - pad.right + 10, y);
  }
  rows.forEach((row, index) => {
    const x = pad.left + index * step + step / 2,
      open = yPrice(valueOf(row.open)),
      close = yPrice(valueOf(row.close)),
      high = yPrice(valueOf(row.high)),
      low = yPrice(valueOf(row.low)),
      rising = valueOf(row.close) >= valueOf(row.open),
      color = rising ? "#70ffcb" : "#ff7a90";
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + 0.5, high);
    ctx.lineTo(x + 0.5, low);
    ctx.stroke();
    ctx.fillRect(
      x - candleWidth / 2,
      Math.min(open, close),
      candleWidth,
      Math.max(1, Math.abs(close - open)),
    );
  });
  const labelIndexes = [0, Math.floor((rows.length - 1) / 2), rows.length - 1];
  ctx.textBaseline = "bottom";
  labelIndexes.forEach((index) => {
    const row = rows[index],
      x = pad.left + index * step + step / 2;
    ctx.textAlign =
      index === 0 ? "left" : index === rows.length - 1 ? "right" : "center";
    ctx.fillText(
      new Date(row.timestamp * 1000).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }),
      x,
      height - 4,
    );
  });
  state.chartGeometry = {
    rows,
    snapshots: sortedSnapshots,
    pad,
    step,
    dataRight,
    width,
    height,
    priceMin,
    priceMax,
    basePriceMin,
    basePriceMax,
    priceHeight,
  };
  updateChartNavigator(baseRows, windowRows);
  $("mapTotal").textContent = formatCompact(summary.long + summary.short);
  $("longMap").textContent = formatCompact(summary.long);
  $("shortMap").textContent = formatCompact(summary.short);
  $("mapCoverage").textContent = `${state.data.liquidation_map.length} price buckets · ${snapshots.length} captured snapshots`;
  $("peakBucket").textContent = summary.peak
    ? `${formatPrice(summary.peak.low_price)} to ${formatPrice(summary.peak.high_price)}`
    : "N/A";
  $("peakValue").textContent = summary.peak
    ? `${formatCompact(summary.peakValue)} potential exposure`
    : "No liquidation cluster";
  $("sourceCoverage").textContent = "5m OHLCV + liquidation-map snapshots";
}
function renderPressureBars() {
  const summary = summarizeMap(state.data.liquidation_map),
    total = summary.long + summary.short,
    longShare = total ? (summary.long / total) * 100 : 0,
    shortShare = total ? (summary.short / total) * 100 : 0;
  $("pressureBars").innerHTML =
    `<div class="pressure-line"><span>Long liq levels</span><strong class="positive">${esc(formatCompact(summary.long))}</strong><div><i class="long" style="width:${longShare}%"></i></div></div><div class="pressure-line"><span>Short liq levels</span><strong class="negative">${esc(formatCompact(summary.short))}</strong><div><i class="short" style="width:${shortShare}%"></i></div></div><div class="pressure-meta"><span>Dominant side</span><strong>${summary.long >= summary.short ? "Long" : "Short"} · ${pct.format(Math.max(longShare, shortShare))}%</strong></div>`;
}
function renderChart() {
  const history = state.data.market_history || {};
  $("riskMethod").textContent =
    "Potential liquidation intensity by price and 5m snapshot, with Hyperliquid candles overlaid. Earlier columns use the first captured baseline until more snapshots accumulate.";
  if (state.chartCandleLive && state.chartMapLive)
    $("chartStatus").textContent =
      `Live 5m OHLCV + liquidation map · updated ${formatDate(history.captured_at)}`;
  else if (state.chartCandleLive)
    $("chartStatus").textContent =
      "Live 5m OHLCV · retained liquidation snapshot · retry in 5m";
  else if (state.chartMapLive && !(history.candles || []).length)
    $("chartStatus").textContent =
      "Candle feed (Hyperliquid) unavailable · the heatmap needs candles for its time axis · map totals and positions below are live · retry in 5m";
  else if (state.chartMapLive)
    $("chartStatus").textContent =
      "Live liquidation map · retained OHLCV snapshot · retry in 5m";
  else
    $("chartStatus").textContent = history.captured_at
      ? "Snapshot history · connecting to live chart"
      : "Connecting live 5m chart";
  queueChartDraw();
}
function renderFrames() {
  const o = state.data.overview;
  $("liquidationFrames").innerHTML = [
    ["1 hour", "1h"],
    ["4 hours", "4h"],
    ["1 day", "1d"],
    ["7 days", "7d"],
  ]
    .map(
      ([label, key]) =>
        `<article><span>${label}</span><strong class="positive">L ${esc(formatCompact(o[`long_liquidation_${key}`]))}</strong><strong class="negative">S ${esc(formatCompact(o[`short_liquidation_${key}`]))}</strong></article>`,
    )
    .join("");
}
function positionKey(position) {
  return `${position.wallet || "unknown"}_${position.size || 0}_${position.open_time || 0}`;
}
function observePositionSet(positions, capturedAt, markPrice) {
  const next = new Map(
    (positions || []).map((position) => [positionKey(position), position]),
  );
  state.newPositionIds = new Set();
  if (state.previousPositionMap) {
    next.forEach((_, key) => {
      if (!state.previousPositionMap.has(key)) state.newPositionIds.add(key);
    });
    state.previousPositionMap.forEach((position, key) => {
      if (next.has(key)) return;
      const size = valueOf(position.size),
        mark = valueOf(markPrice, valueOf(position.mark_price)),
        notional = valueOf(
          position.position_value,
          Math.abs(size) * mark,
        );
      state.recentLiquidations.unshift({
        wallet: position.wallet,
        side: size >= 0 ? "long" : "short",
        notional,
        liquidationPrice: estimateLiquidation(position),
        detectedAt: capturedAt || new Date().toISOString(),
      });
    });
    state.recentLiquidations = state.recentLiquidations.slice(0, 8);
  }
  state.previousPositionMap = next;
}
function renderLiquidationFeed() {
  const feed = $("recentLiqsFeed");
  if (!state.recentLiquidations.length) {
    feed.innerHTML =
      '<div class="feed-empty">Watching the next 5m comparison.</div>';
    return;
  }
  feed.innerHTML = state.recentLiquidations
    .map(
      (item) =>
        `<a class="liquidation-feed-item" href="https://birdeye.so/perps/wallet/${encodeURIComponent(item.wallet || "")}" target="_blank" rel="noreferrer"><span class="feed-side ${item.side}">${esc(item.side)} exit</span><strong>${esc(formatCompact(item.notional))}</strong><span class="feed-wallet">${esc(shortWallet(item.wallet))}</span><time>${esc(new Date(item.detectedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))}</time>${item.liquidationPrice ? `<small>Est. liq ${esc(formatPrice(item.liquidationPrice))}</small>` : ""}</a>`,
    )
    .join("");
}
function renderBulkOrders() {
  const mark = valueOf(state.data.overview.price),
    positions = state.chartPositions.length
      ? state.chartPositions
      : state.data.positions,
    rows = positions
      .map((position) => ({
        position,
        notional: valueOf(
          position.position_value,
          Math.abs(valueOf(position.size)) * mark,
        ),
      }))
      .filter((item) => item.notional >= 100_000)
      .sort((a, b) => b.notional - a.notional)
      .slice(0, 8),
    feed = $("bulkOrdersFeed");
  if (!rows.length) {
    feed.innerHTML =
      '<div class="feed-empty">None of the 50 largest positions is above $100K.</div>';
    return;
  }
  feed.innerHTML = rows
    .map(({ position, notional }) => {
      const side = valueOf(position.size) >= 0 ? "long" : "short";
      return `<a class="liquidation-feed-item" href="https://birdeye.so/perps/wallet/${encodeURIComponent(position.wallet || "")}" target="_blank" rel="noreferrer"><span class="feed-side order ${side}">${side}</span><strong>${esc(formatCompact(notional))}</strong><span class="feed-wallet">${esc(shortWallet(position.wallet))}</span><time>${esc(formatDate((valueOf(position.open_time) || 0) * 1000))}</time></a>`;
    })
    .join("");
}
function positionNotional(position) {
  return valueOf(
    position.position_value,
    Math.abs(valueOf(position.size)) *
      valueOf(position.mark_price, state.data.overview.price),
  );
}
function filteredPositions() {
  let rows = [...state.data.positions];
  if (state.side !== "all")
    rows = rows.filter(
      (row) => (valueOf(row.size) >= 0 ? "long" : "short") === state.side,
    );
  const sorters = {
    notional: (a, b) => positionNotional(b) - positionNotional(a),
    pnl: (a, b) => valueOf(b.unrealized_pnl) - valueOf(a.unrealized_pnl),
    leverage: (a, b) => valueOf(b.leverage_value) - valueOf(a.leverage_value),
    newest: (a, b) => valueOf(b.open_time) - valueOf(a.open_time),
  };
  return rows.sort(sorters[state.sort]);
}
function renderPositionSummary() {
  const rows = state.data.positions,
    mark = valueOf(state.data.overview.price);
  let long = 0,
    short = 0,
    pnl = 0,
    lev = 0;
  rows.forEach((row) => {
    const notional = positionNotional(row);
    if (valueOf(row.size) >= 0) long += notional;
    else short += notional;
    pnl += valueOf(row.unrealized_pnl);
    lev += valueOf(row.leverage_value);
  });
  const stats = [
    ["Top-50 long value", formatCompact(long)],
    ["Top-50 short value", formatCompact(short)],
    ["Top-50 uPnL", formatCompact(pnl)],
    [
      "Average leverage",
      rows.length ? `${pct.format(lev / rows.length)}x` : "N/A",
    ],
  ];
  $("positionSummary").innerHTML = stats
    .map(
      ([label, val]) =>
        `<div><span>${esc(label)}</span><strong>${esc(val)}</strong></div>`,
    )
    .join("");
}
function renderPositions() {
  const rows = filteredPositions(),
    shown = rows.slice(0, state.visible);
  $("positionsBody").innerHTML =
    shown
      .map((row) => {
        const size = valueOf(row.size),
          pnl = valueOf(row.unrealized_pnl),
          providerLiq = row.liquidation_price != null && finite(row.liquidation_price)
            ? valueOf(row.liquidation_price)
            : null,
          liq = providerLiq ?? estimateLiquidation(row),
          leverage = row.leverage_value != null && finite(row.leverage_value)
            ? `${pct.format(row.leverage_value)}x${row.leverage_type ? ` (${row.leverage_type})` : ""}`
            : "N/A",
          isNew = state.newPositionIds.has(positionKey(row)),
          openedAt = valueOf(row.open_time)
            ? formatDate(valueOf(row.open_time) * 1000)
            : "Open time unavailable";
        return `<tr class="${isNew ? "row-new" : ""}"><td class="wallet-cell" title="${esc(row.wallet)}"><a href="https://birdeye.so/perps/wallet/${encodeURIComponent(row.wallet || "")}" target="_blank" rel="noreferrer">${esc(shortWallet(row.wallet))}</a>${isNew ? '<span class="badge-new">New</span>' : ""}<small>${esc(openedAt)}</small></td><td><span class="side-label ${size >= 0 ? "long" : "short"}">${size >= 0 ? "Long" : "Short"}</span></td><td class="numeric">${esc(number.format(size))}</td><td class="numeric">${esc(formatPrice(row.entry_price))}</td><td class="numeric">${esc(formatPrice(row.mark_price))}</td><td class="numeric">${liq ? `${providerLiq == null ? "~" : ""}${esc(formatPrice(liq))}` : "N/A"}</td><td class="numeric">${esc(leverage)}</td><td class="numeric ${pnl >= 0 ? "positive" : "negative"}">${esc(usd.format(pnl))}</td></tr>`;
      })
      .join("") ||
    '<tr><td class="loading-row" colspan="8">No positions match this filter.</td></tr>';
  $("positionCount").textContent =
    `${shown.length}/${rows.length} shown · the ${state.data.positions.length} largest positions by value`;
  $("loadMore").hidden = shown.length >= rows.length;
  renderPositionSummary();
}
function renderTraders() {
  const rows =
    state.data.traders_by_timeframe?.[state.traderTimeframe] || [];
  $("traderRows").innerHTML =
    rows
      .slice(0, 20)
      .map((row, index) => {
        const pnl = valueOf(row.total_pnl, valueOf(row.pnl)),
          equity = valueOf(row.perp_equity, valueOf(row.equity)),
          volume = valueOf(row.volume_usd, valueOf(row.volume)),
          winRate = row.win_rate != null && finite(row.win_rate)
            ? `${pct.format(valueOf(row.win_rate) * 100)}%`
            : "N/A",
          roe = row.roe != null && finite(row.roe)
            ? `${pct.format(valueOf(row.roe) * 100)}%`
            : "N/A",
          bias = row.bias_text || row.bias || "Neutral";
        return `<tr><td class="numeric rank-cell">${index + 1}</td><td class="wallet-cell"><a href="https://birdeye.so/perps/wallet/${encodeURIComponent(row.wallet || "")}" target="_blank" rel="noreferrer">${esc(shortWallet(row.wallet))}</a></td><td class="numeric">${esc(formatUsd(equity))}</td><td class="numeric ${pnl >= 0 ? "positive" : "negative"}">${esc(formatUsd(pnl))}</td><td class="numeric">${esc(winRate)}</td><td class="numeric ${valueOf(row.roe) >= 0 ? "positive" : "negative"}">${esc(roe)}</td><td class="numeric">${esc(formatCompact(volume))}</td><td class="numeric">${esc(bias)}</td></tr>`;
      })
      .join("") ||
    '<tr><td class="loading-row" colspan="8">Trader leaderboard unavailable for this timeframe.</td></tr>';
  $("tradersMode").textContent = state.traderCapturedAt
    ? "Live backend"
    : "Snapshot data";
  $("tradersBanner").classList.toggle("live", Boolean(state.traderCapturedAt));
  $("tradersStatus").textContent = state.traderCapturedAt
    ? `${state.traderTimeframe.toUpperCase()} leaderboard updated ${formatDate(state.traderCapturedAt)}.`
    : `${state.traderTimeframe.toUpperCase()} snapshot from Birdeye Data.`;
}
async function refreshTraders() {
  if (state.traderLoading || !state.config || !state.data) return;
  const timeframe = state.traderTimeframe;
  state.traderLoading = true;
  $("tradersStatus").textContent =
    `Refreshing ${timeframe.toUpperCase()} leaderboard.`;
  try {
    const url = apiUrl("api/traders");
    url.searchParams.set("timeframe", timeframe);
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) throw new Error("Leaderboard unavailable");
    const payload = await response.json();
    if (!Array.isArray(payload.traders)) throw new Error("Invalid leaderboard response");
    state.data.traders_by_timeframe[timeframe] = payload.traders;
    if (state.traderTimeframe === timeframe) {
      state.traderCapturedAt = payload.captured_at || new Date().toISOString();
      renderTraders();
    }
  } catch (_) {
    if (state.traderTimeframe === timeframe) {
      state.traderCapturedAt = null;
      renderTraders();
      $("tradersStatus").textContent =
        `${timeframe.toUpperCase()} query failed. Showing repository snapshot.`;
    }
  } finally {
    state.traderLoading = false;
    if (state.traderTimeframe !== timeframe) refreshTraders();
  }
}
function renderSnapshotMeta() {
  const live = state.chartCandleLive || state.chartMapLive;
  $("snapshotTime").textContent =
    `Observed ${formatDate(state.data.fetched_at)}`;
  $("refreshState").textContent = live
    ? "Chart auto-live"
    : "Repository snapshot";
  setStatus(live ? "live" : "", live ? "Live chart" : "Snapshot data");
}
function renderAll() {
  renderIdentity();
  renderMetrics();
  renderChart();
  renderFrames();
  renderPressureBars();
  renderLiquidationFeed();
  renderBulkOrders();
  renderPositions();
  renderTraders();
  renderSnapshotMeta();
}
function mergeByTimestamp(previous = [], incoming = []) {
  const rows = new Map();
  [...previous, ...incoming].forEach((row) => rows.set(row.timestamp, row));
  const cutoff = Math.floor(Date.now() / 1000) - 24 * 3600;
  return [...rows.values()]
    .filter((row) => row.timestamp >= cutoff)
    .sort((a, b) => a.timestamp - b.timestamp);
}
function mergeHeatmapSnapshots(previous = [], incoming = []) {
  const rows = new Map();
  [...previous, ...incoming].forEach((row) =>
    rows.set(
      row.timestamp,
      mapSnapshot(row.timestamp, row.levels, row.mode || "provider"),
    ),
  );
  const cutoff = Math.floor(Date.now() / 1000) - 24 * 3600;
  return [...rows.values()]
    .filter((row) => row.timestamp >= cutoff)
    .sort((a, b) => a.timestamp - b.timestamp);
}
function saveChartHistory() {
  try {
    localStorage.setItem(
      `perps-history-${state.config.symbol}`,
      JSON.stringify(state.data.market_history),
    );
  } catch (_) {
    // The repository snapshot remains the fallback when browser storage is unavailable.
  }
}
function restoreChartHistory() {
  try {
    const cached = JSON.parse(
      localStorage.getItem(`perps-history-${state.config.symbol}`),
    );
    if (!cached) return;
    state.data.market_history = {
      ...state.data.market_history,
      candles: mergeByTimestamp(
        state.data.market_history?.candles,
        cached.candles,
      ),
      heatmap_snapshots: mergeHeatmapSnapshots(
        state.data.market_history?.heatmap_snapshots,
        cached.heatmap_snapshots,
      ),
      captured_at: cached.captured_at || state.data.market_history?.captured_at,
    };
  } catch (_) {
    // Ignore malformed or blocked local storage.
  }
}
async function fetchMarketHistory() {
  return Promise.allSettled([
    apiGet("api/candles", { symbol: state.config.symbol }).then(
      (payload) => payload.candles || [],
    ),
    apiGet("api/market", { symbol: state.config.symbol }),
  ]);
}
// GET one of this app's API routes; a non-2xx answer becomes an Error carrying the server's message.
// API paths resolve against the page, so the tab works at / (alone) and at /tabs/terminal/ (in the app).
const apiUrl = (path) => new URL(path.replace(/^\//, ""), document.baseURI);
async function apiGet(path, params = {}) {
  const url = apiUrl(path);
  Object.entries(params).forEach(([key, value]) =>
    url.searchParams.set(key, value),
  );
  const response = await fetch(url, { cache: "no-store" });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(payload.error || `Request failed (HTTP ${response.status})`);
  return payload;
}
async function refreshMarketHistory() {
  if (state.chartRefreshing || !state.config || !state.data) return;
  state.chartRefreshing = true;
  state.chartLastCheck = Date.now();
  $("chartRefresh").disabled = true;
  $("refreshButton").disabled = true;
  $("chartStatus").textContent = "Syncing live 5m chart";
  const [candles, market] = await fetchMarketHistory();
  const history = state.data.market_history || {};
  state.chartCandleLive = candles.status === "fulfilled";
  state.chartMapLive = market.status === "fulfilled";
  if (state.chartCandleLive)
    history.candles = mergeByTimestamp(history.candles, candles.value);
  if (state.chartMapLive) {
    const sampledPositions = Array.isArray(market.value.positions)
      ? market.value.positions
      : [];
    observePositionSet(
      sampledPositions,
      market.value.captured_at,
      market.value.overview?.price,
    );
    state.chartPositions = sampledPositions;
    state.data.overview = market.value.overview;
    state.data.positions = sampledPositions;
    state.data.liquidation_map = normalizeLevels(
      market.value.liquidation_map,
      market.value.methodology?.map_mode || "provider",
    );
    state.data.methodology = market.value.methodology;
    state.data.fetched_at = market.value.captured_at;
    state.data.mode = "live";
    history.heatmap_snapshots = mergeHeatmapSnapshots(
      history.heatmap_snapshots,
      [
        mapSnapshot(
          new Date(market.value.captured_at).getTime() / 1000,
          market.value.liquidation_map,
          market.value.methodology?.map_mode || "provider",
        ),
      ],
    );
  }
  if (state.chartCandleLive || state.chartMapLive)
    history.captured_at = new Date().toISOString();
  history.resolution = "5m";
  state.data.market_history = history;
  saveChartHistory();
  renderAll();
  state.chartRefreshing = false;
  $("chartRefresh").disabled = false;
  $("refreshButton").disabled = false;
}
function inspectChart(event) {
  const geometry = state.chartGeometry;
  if (!geometry?.rows?.length) return;
  const rect = event.currentTarget.getBoundingClientRect(),
    x = event.clientX - rect.left,
    y = event.clientY - rect.top;
  if (
    x < geometry.pad.left ||
    x > geometry.dataRight ||
    y < geometry.pad.top ||
    y > geometry.height - geometry.pad.bottom
  ) {
    hideChartInspection();
    return;
  }
  const index = Math.max(
      0,
      Math.min(
        geometry.rows.length - 1,
        Math.floor((x - geometry.pad.left) / geometry.step),
      ),
    ),
    row = geometry.rows[index],
    hoverPrice =
      geometry.priceMax -
      ((y - geometry.pad.top) / geometry.priceHeight) *
        (geometry.priceMax - geometry.priceMin);
  let snapshot = geometry.snapshots[0];
  geometry.snapshots.forEach((item) => {
    if (item.timestamp <= row.timestamp) snapshot = item;
  });
  const levels = normalizeLevels(snapshot?.levels || [], snapshot?.mode),
    level = levels.find(
      (item) =>
        hoverPrice >= item.low_price && hoverPrice <= item.high_price,
    ),
    exposure = summarizeMap(levels);
  if (!level) {
    state.chartHover = null;
    $("chartTooltip").hidden = true;
    $("chartCursor").textContent =
      `${formatDate(row.timestamp * 1000)} · O ${formatPrice(row.open)} H ${formatPrice(row.high)} L ${formatPrice(row.low)} C ${formatPrice(row.close)} · mapped exposure ${formatCompact(exposure.long + exposure.short)}`;
    drawMarketChart();
    return;
  }
  const hoverKey = `${snapshot?.timestamp || 0}_${level.low_price}_${level.high_price}`,
    shouldRedraw = state.chartHover?.key !== hoverKey,
    tooltip = $("chartTooltip");
  state.chartHover = { key: hoverKey, level };
  tooltip.innerHTML =
    `<strong>${esc(formatPrice(level.low_price))} - ${esc(formatPrice(level.high_price))}</strong><span><em>Positions</em><b>${esc(compact.format(level.position_count))}</b></span><span><em>Long liq</em><b class="positive">${esc(formatCompact(level.long_liq_value))}</b></span><span><em>Cum long</em><b class="positive">${esc(formatCompact(level.cum_long_liq_value))}</b></span><span><em>Short liq</em><b class="negative">${esc(formatCompact(level.short_liq_value))}</b></span><span><em>Cum short</em><b class="negative">${esc(formatCompact(level.cum_short_liq_value))}</b></span>`;
  tooltip.hidden = false;
  const wrap = $("chartCanvasWrap"),
    left = Math.min(
      wrap.clientWidth - tooltip.offsetWidth - 8,
      Math.max(8, x + 14),
    ),
    top = Math.min(
      wrap.clientHeight - tooltip.offsetHeight - 8,
      Math.max(8, y + 14),
    );
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${top}px`;
  $("chartCursor").textContent =
    `${formatDate(row.timestamp * 1000)} · O ${formatPrice(row.open)} H ${formatPrice(row.high)} L ${formatPrice(row.low)} C ${formatPrice(row.close)} · bucket ${formatPrice(level.low_price)} to ${formatPrice(level.high_price)} · ${formatCompact(level.long_liq_value + level.short_liq_value)}`;
  if (shouldRedraw) drawMarketChart();
}
function hideChartInspection() {
  if (!state.chartHover && $("chartTooltip").hidden) return;
  state.chartHover = null;
  $("chartTooltip").hidden = true;
  $("chartCursor").textContent = CHART_CURSOR_DEFAULT;
  drawMarketChart();
}
function setChartYZoom(zoom, anchorPrice, anchorFraction = 0.5) {
  const geometry = state.chartGeometry;
  if (!geometry) return;
  const nextZoom = Math.max(1, Math.min(MAX_CHART_Y_ZOOM, zoom)),
    baseSpan = geometry.basePriceMax - geometry.basePriceMin,
    nextSpan = baseSpan / nextZoom,
    fraction = Math.max(0, Math.min(1, anchorFraction)),
    anchor = finite(anchorPrice)
      ? valueOf(anchorPrice)
      : (geometry.priceMin + geometry.priceMax) / 2;
  let priceMax = anchor + fraction * nextSpan,
    priceMin = priceMax - nextSpan;
  if (priceMin < geometry.basePriceMin) {
    priceMax += geometry.basePriceMin - priceMin;
    priceMin = geometry.basePriceMin;
  }
  if (priceMax > geometry.basePriceMax) {
    priceMin -= priceMax - geometry.basePriceMax;
    priceMax = geometry.basePriceMax;
  }
  state.chartYZoom = nextZoom;
  state.chartYCenter = nextZoom <= 1.0001 ? null : (priceMin + priceMax) / 2;
  clearChartInspection();
  $("chartCursor").textContent =
    `Vertical price zoom ${nextZoom.toFixed(1)}x. Drag up to zoom in, down to zoom out.`;
  queueChartDraw();
}
function resetChartYZoom() {
  state.chartYZoom = 1;
  state.chartYCenter = null;
  clearChartInspection();
  queueChartDraw();
}
function beginChartYZoom(event) {
  const geometry = state.chartGeometry;
  if (!geometry || event.button !== 0) return;
  const canvasRect = $("marketChart").getBoundingClientRect(),
    pointerY = Math.max(
      geometry.pad.top,
      Math.min(
        geometry.height - geometry.pad.bottom,
        event.clientY - canvasRect.top,
      ),
    ),
    anchorFraction =
      (pointerY - geometry.pad.top) / geometry.priceHeight,
    anchorPrice =
      geometry.priceMax -
      anchorFraction * (geometry.priceMax - geometry.priceMin),
    handle = event.currentTarget;
  state.chartYDrag = {
    pointerId: event.pointerId,
    pointerY: event.clientY,
    zoom: state.chartYZoom,
    anchorFraction,
    anchorPrice,
  };
  handle.setPointerCapture(event.pointerId);
  handle.classList.add("dragging");
  event.preventDefault();
}
function moveChartYZoom(event) {
  const drag = state.chartYDrag;
  if (!drag || drag.pointerId !== event.pointerId) return;
  event.preventDefault();
  const distance = drag.pointerY - event.clientY,
    zoom = drag.zoom * Math.exp(distance / CHART_Y_DRAG_DISTANCE);
  setChartYZoom(zoom, drag.anchorPrice, drag.anchorFraction);
}
function endChartYZoom(event) {
  const drag = state.chartYDrag;
  if (!drag || drag.pointerId !== event.pointerId) return;
  const handle = event.currentTarget;
  if (handle.hasPointerCapture(event.pointerId))
    handle.releasePointerCapture(event.pointerId);
  handle.classList.remove("dragging");
  state.chartYDrag = null;
  $("chartCursor").textContent = CHART_CURSOR_DEFAULT;
}
function keyChartYZoom(event) {
  if (!state.chartGeometry) return;
  if (!["ArrowUp", "ArrowDown", "Home"].includes(event.key)) return;
  event.preventDefault();
  if (event.key === "Home") {
    resetChartYZoom();
    return;
  }
  const factor = event.key === "ArrowUp" ? 1.2 : 1 / 1.2;
  setChartYZoom(state.chartYZoom * factor);
}
function beginChartPan(event) {
  const span = state.chartWindowEnd - state.chartWindowStart;
  if (event.button !== 0 || span >= 0.9999) return;
  const track = $("chartNavigatorTrack"),
    selection = event.currentTarget;
  state.chartPan = {
    pointerId: event.pointerId,
    pointerX: event.clientX,
    start: state.chartWindowStart,
    end: state.chartWindowEnd,
    width: Math.max(1, track.clientWidth),
  };
  selection.setPointerCapture(event.pointerId);
  selection.classList.add("dragging");
  event.preventDefault();
}
function moveChartPan(event) {
  const drag = state.chartPan;
  if (!drag || drag.pointerId !== event.pointerId) return;
  const delta = (event.clientX - drag.pointerX) / drag.width,
    span = drag.end - drag.start,
    start = Math.max(0, Math.min(1 - span, drag.start + delta));
  setChartWindow(start, start + span);
}
function endChartPan(event) {
  const drag = state.chartPan;
  if (!drag || drag.pointerId !== event.pointerId) return;
  const selection = event.currentTarget;
  if (selection.hasPointerCapture(event.pointerId))
    selection.releasePointerCapture(event.pointerId);
  selection.classList.remove("dragging");
  state.chartPan = null;
}
// Every 5 minutes while the page is visible; a hidden browser tab makes no API calls, and the
// visibilitychange handler in bindEvents() catches up when the tab is shown again.
function scheduleRefresh() {
  clearInterval(state.chartTimer);
  state.chartTimer = setInterval(() => {
    if (document.hidden) return;
    refreshMarketHistory();
    refreshTraders();
  }, FIVE_MINUTES);
}
async function fetchWalletData(type, wallet) {
  const url = apiUrl("api/wallet");
  url.searchParams.set("type", type);
  url.searchParams.set("wallet", wallet);
  const response = await fetch(url, { cache: "no-store" });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Wallet query failed");
  return payload.data;
}
async function lookupWallet(event) {
  event.preventDefault();
  const address = $("walletInput").value.trim();
  $("walletError").textContent = "";
  if (!/^0x[a-fA-F0-9]{40}$/.test(address)) {
    $("walletError").textContent =
      "Enter a valid 42-character EVM wallet address.";
    return;
  }
  const button = $("walletButton");
  button.disabled = true;
  $("walletButtonLabel").textContent = "Analyzing";
  $("walletResults").innerHTML =
    '<div class="empty-state"><strong>Loading wallet</strong><span>Requesting account overview and open positions.</span></div>';
  try {
    const [overview, positions] = await Promise.all([
      fetchWalletData("overview", address),
      fetchWalletData("open_positions", address),
    ]);
    const cards = [
      ["Perp equity", formatCompact(overview.perp_equity ?? overview.equity)],
      ["Total PnL", formatCompact(overview.total_pnl ?? overview.pnl)],
      ["Unrealized PnL", formatCompact(overview.unrealized_pnl)],
      ["Realized PnL", formatCompact(overview.realized_pnl)],
      [
        "Win rate",
        overview.win_rate != null && finite(overview.win_rate)
          ? `${pct.format(valueOf(overview.win_rate) * 100)}%`
          : "N/A",
      ],
      [
        "ROE",
        overview.roe != null && finite(overview.roe)
          ? `${pct.format(valueOf(overview.roe) * 100)}%`
          : "N/A",
      ],
      [
        "ROI",
        overview.roi != null && finite(overview.roi)
          ? `${pct.format(valueOf(overview.roi) * 100)}%`
          : "N/A",
      ],
      ["Volume", formatCompact(overview.volume_usd ?? overview.volume)],
      [
        "Leverage",
        overview.leverage != null && finite(overview.leverage)
          ? `${pct.format(valueOf(overview.leverage))}x`
          : "N/A",
      ],
      ["Long value", formatCompact(overview.long_value)],
      ["Short value", formatCompact(overview.short_value)],
      [
        "Bias",
        overview.bias_text ||
          overview.bias ||
          (valueOf(overview.long_value) > valueOf(overview.short_value)
            ? "Bullish"
            : "Bearish"),
      ],
      [
        "Open positions",
        compact.format(Array.isArray(positions) ? positions.length : 0),
      ],
    ];
    $("walletResults").innerHTML =
      `<div class="wallet-kpis">${cards.map(([label, val]) => `<div><span>${esc(label)}</span><strong>${esc(val)}</strong></div>`).join("")}</div>`;
    const walletPositions = Array.isArray(positions) ? positions : [];
    $("walletPositions").hidden = !walletPositions.length;
    $("walletPositionRows").innerHTML = walletPositions
      .map((position) => {
        const size = valueOf(position.size),
          pnl = valueOf(position.unrealized_pnl),
          funding = valueOf(
            position.cum_funding_since_open,
            valueOf(position.funding_accrued),
          ),
          providerLiq = position.liquidation_price != null && finite(position.liquidation_price)
            ? valueOf(position.liquidation_price)
            : null,
          liq = providerLiq ?? estimateLiquidation(position),
          leverage = position.leverage_value != null && finite(position.leverage_value)
            ? `${pct.format(position.leverage_value)}x${position.leverage_type ? ` (${position.leverage_type})` : ""}`
            : "N/A",
          roe = position.roe != null && finite(position.roe)
            ? `${pct.format(valueOf(position.roe) * 100)}%`
            : "N/A";
        return `<tr><td>${esc(position.token || "N/A")}</td><td><span class="side-label ${size >= 0 ? "long" : "short"}">${size >= 0 ? "Long" : "Short"}</span></td><td class="numeric">${esc(number.format(size))}</td><td class="numeric">${esc(formatPrice(position.entry_price))}</td><td class="numeric">${esc(formatPrice(position.mark_price))}</td><td class="numeric">${liq ? `${providerLiq == null ? "~" : ""}${esc(formatPrice(liq))}` : "N/A"}</td><td class="numeric">${esc(leverage)}</td><td class="numeric ${valueOf(position.roe) >= 0 ? "positive" : "negative"}">${esc(roe)}</td><td class="numeric ${pnl >= 0 ? "positive" : "negative"}">${esc(usd.format(pnl))}</td><td class="numeric ${funding >= 0 ? "positive" : "negative"}">${esc(usd.format(funding))}</td></tr>`;
      })
      .join("");
  } catch (error) {
    $("walletResults").innerHTML =
      '<div class="empty-state"><strong>Wallet unavailable</strong><span>The provider did not return a wallet profile for this address.</span></div>';
    $("walletError").textContent = error.message;
    $("walletPositions").hidden = true;
  } finally {
    button.disabled = false;
    $("walletButtonLabel").textContent = "Analyze wallet";
  }
}
function bindEvents() {
  $("refreshButton").addEventListener("click", refreshMarketHistory);
  $("walletForm").addEventListener("submit", lookupWallet);
  $("sideFilter").addEventListener("change", (event) => {
    state.side = event.target.value;
    state.visible = 50;
    renderPositions();
  });
  $("sortBy").addEventListener("change", (event) => {
    state.sort = event.target.value;
    renderPositions();
  });
  $("loadMore").addEventListener("click", () => {
    state.visible += 20;
    renderPositions();
  });
  $("chartRefresh").addEventListener("click", refreshMarketHistory);
  document.addEventListener("visibilitychange", () => {
    if (
      !document.hidden &&
      state.data &&
      Date.now() - state.chartLastCheck >= FIVE_MINUTES
    ) {
      refreshMarketHistory();
      refreshTraders();
      scheduleRefresh();
    }
  });
  $("marketChart").addEventListener("pointermove", inspectChart);
  $("marketChart").addEventListener("pointerleave", hideChartInspection);
  $("chartPriceZoomHandle").addEventListener("pointerdown", beginChartYZoom);
  $("chartPriceZoomHandle").addEventListener("pointermove", moveChartYZoom);
  $("chartPriceZoomHandle").addEventListener("pointerup", endChartYZoom);
  $("chartPriceZoomHandle").addEventListener("pointercancel", endChartYZoom);
  $("chartPriceZoomHandle").addEventListener("dblclick", resetChartYZoom);
  $("chartPriceZoomHandle").addEventListener("keydown", keyChartYZoom);
  $("chartZoomStart").addEventListener("input", (event) => {
    setChartWindow(
      valueOf(event.target.value) / CHART_RANGE_STEPS,
      state.chartWindowEnd,
      "start",
    );
  });
  $("chartZoomEnd").addEventListener("input", (event) => {
    setChartWindow(
      state.chartWindowStart,
      valueOf(event.target.value) / CHART_RANGE_STEPS,
      "end",
    );
  });
  $("chartZoomReset").addEventListener("click", resetChartWindow);
  $("chartNavigatorSelection").addEventListener(
    "pointerdown",
    beginChartPan,
  );
  $("chartNavigatorSelection").addEventListener(
    "pointermove",
    moveChartPan,
  );
  $("chartNavigatorSelection").addEventListener("pointerup", endChartPan);
  $("chartNavigatorSelection").addEventListener(
    "pointercancel",
    endChartPan,
  );
  $("chartNavigatorSelection").addEventListener(
    "dblclick",
    resetChartWindow,
  );
  document.querySelectorAll("[data-map-mode]").forEach((button) =>
    button.addEventListener("click", () => {
      state.mapMode = button.dataset.mapMode;
      state.chartHover = null;
      $("chartTooltip").hidden = true;
      document.querySelectorAll("[data-map-mode]").forEach((item) => {
        const active = item === button;
        item.classList.toggle("active", active);
        item.setAttribute("aria-pressed", String(active));
      });
      renderChart();
    }),
  );
  document.querySelectorAll("[data-trader-frame]").forEach((button) =>
    button.addEventListener("click", () => {
      state.traderTimeframe = button.dataset.traderFrame;
      state.traderCapturedAt = null;
      document.querySelectorAll("[data-trader-frame]").forEach((item) => {
        const active = item === button;
        item.classList.toggle("active", active);
        item.setAttribute("aria-pressed", String(active));
      });
      renderTraders();
      refreshTraders();
    }),
  );
  document.querySelectorAll("[data-chart-range]").forEach((button) =>
    button.addEventListener("click", () => {
      state.chartRange = button.dataset.chartRange;
      document.querySelectorAll("[data-chart-range]").forEach((item) => {
        const active = item === button;
        item.classList.toggle("active", active);
        item.setAttribute("aria-pressed", String(active));
      });
      resetChartWindow();
    }),
  );
}
// The first load is live: market (overview, positions, map), 1D traders and candles in parallel.
// This replaces the original's committed data/snapshot.json, so any market works without a refresh script.
async function loadLiveSnapshot(symbol) {
  const [market, traders, candles] = await Promise.allSettled([
    apiGet("api/market", { symbol }),
    apiGet("api/traders", { timeframe: "1d" }),
    apiGet("api/candles", { symbol }),
  ]);
  if (market.status === "rejected") throw market.reason;
  const m = market.value;
  state.chartLastCheck = Date.now();
  state.chartMapLive = true;
  state.chartCandleLive = candles.status === "fulfilled";
  if (traders.status === "fulfilled") state.traderCapturedAt = traders.value.captured_at;
  return {
    symbol,
    venue: "hyperliquid",
    provider: "Birdeye Data",
    fetched_at: m.captured_at,
    mode: "live",
    overview: m.overview,
    positions: m.positions,
    liquidation_map: m.liquidation_map,
    methodology: m.methodology,
    traders_by_timeframe: {
      "1d": traders.status === "fulfilled" ? traders.value.traders : [],
    },
    market_history: {
      resolution: "5m",
      captured_at: m.captured_at,
      candles: candles.status === "fulfilled" ? candles.value.candles : [],
      heatmap_snapshots: [],
    },
  };
}
function bindMarketPicker(presets) {
  const select = $("presetSelect"),
    input = $("marketInput"),
    error = $("marketError");
  select.innerHTML =
    presets
      .map(
        (preset) =>
          `<option value="${esc(preset.id)}">${esc(preset.label)}</option>`,
      )
      .join("") + '<option value="">Other market…</option>';
  select.value = state.config.presetId || "";
  input.value = state.config.presetId ? "" : state.config.symbol;
  select.addEventListener("change", () => {
    if (select.value) window.location.search = `?preset=${encodeURIComponent(select.value)}`;
    else input.focus();
  });
  $("marketForm").addEventListener("submit", (event) => {
    event.preventDefault();
    error.textContent = "";
    try {
      const symbol = Inputs.validate(input.value);
      window.location.search = `?market=${encodeURIComponent(symbol)}`;
    } catch (problem) {
      error.textContent = problem.message;
    }
  });
  apiGet("api/markets")
    .then((payload) => {
      $("marketList").innerHTML = (payload.markets || [])
        .map((row) => `<option value="${esc(row.symbol)}"></option>`)
        .join("");
    })
    .catch(() => {
      // The picker still accepts a typed symbol when the market list is unavailable.
    });
}
async function init() {
  bindEvents();
  let resolved;
  try {
    resolved = await Inputs.resolve();
  } catch (error) {
    setStatus("error", "Presets unavailable");
    $("pageTitle").textContent = "Could not load presets";
    $("heroDescription").textContent = error.message;
    return;
  }
  if (resolved.error) {
    state.config = { symbol: resolved.raw, presetId: null };
    bindMarketPicker(resolved.presets);
    state.config = null;
    setStatus("error", "Invalid market");
    $("pageTitle").textContent = "Market not recognised";
    $("heroDescription").textContent = resolved.error;
    return;
  }
  state.config = resolved.config;
  bindMarketPicker(resolved.presets);
  $("pageTitle").textContent = `${state.config.name} perps intelligence`;
  $("heroDescription").textContent = `Loading ${state.config.symbol} from Birdeye Data…`;
  try {
    state.data = normalizedData(await loadLiveSnapshot(state.config.symbol));
    state.chartPositions = [...state.data.positions];
    observePositionSet(
      state.data.positions,
      state.data.fetched_at,
      state.data.overview.price,
    );
    ensureHeatmapBaseline();
    restoreChartHistory();
    renderAll();
    new ResizeObserver(() => drawMarketChart()).observe($("marketChart"));
    scheduleRefresh();
  } catch (error) {
    setStatus("error", "Data unavailable");
    $("pageTitle").textContent = `${state.config.symbol}: data unavailable`;
    $("heroDescription").textContent = error.message;
    $("chartStatus").textContent = error.message;
  }
}
init();
