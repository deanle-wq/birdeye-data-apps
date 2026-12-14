"use strict";
// Holders tab: reads /api/holders for one token and draws the bubble map, the
// rank clusters and the holder table (the calculation lives in bubble.js), then
// /api/holder-trend for the holders vs price chart.
(() => {
  const $ = (id) => document.getElementById(id);
  const fmtNum = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
  const fmtAmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
  const pct = (v) => (v === null || v === undefined || !Number.isFinite(v) ? "n/a" : `${v.toFixed(2)}%`);
  const short = (a) => (a ? `${a.slice(0, 5)}…${a.slice(-4)}` : "unknown");
  const ticker = (s) => `$${String(s).replace(/^\$+/, "")}`; // some symbols already start with $ (WIF)
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  const state = { data: null, top: Bubble.DEFAULT_VIEW, sorted: [], zoom: 1, panX: 0, panY: 0, nodes: [], world: [], busy: false,
    trend: Inputs.DEFAULT_TREND, trends: {}, trendData: null, trendBusy: false };
  const fmtPrice = (v) => (v == null ? "n/a" : `$${v >= 1 ? v.toLocaleString("en-US", { maximumFractionDigits: 2 }) : v.toPrecision(3)}`);
  const signed = (v, digits = 1) => (v == null || !Number.isFinite(v) ? "n/a" : `${v > 0 ? "+" : ""}${v.toFixed(digits)}%`);

  function status(text, kind = "ok") {
    $("statusText").textContent = text;
    $("status").className = `status ${kind}`;
  }
  function message(text, kind = "error") {
    const el = $("message");
    el.hidden = !text;
    el.textContent = text || "";
    el.className = `message ${kind}`;
  }
  function show(ids, visible) {
    ids.forEach((id) => { $(id).hidden = !visible; });
  }

  function setUrl(config) {
    const params = new URLSearchParams();
    params.set("address", config.address);
    if (config.chain && config.chain !== "solana") params.set("chain", config.chain);
    if (config.top !== Bubble.DEFAULT_VIEW) params.set("top", String(config.top));
    if (config.trend && config.trend !== Inputs.DEFAULT_TREND) params.set("trend", config.trend);
    history.replaceState(null, "", `?${params}`);
  }

  async function load(config, { refresh = false } = {}) {
    if (state.busy) return;
    state.busy = true;
    $("submit").disabled = true;
    message("");
    status("Reading holders…", "busy");
    try {
      const query = new URLSearchParams({ address: config.address, chain: config.chain });
      if (refresh) query.set("refresh", "1");
      const response = await fetch(`api/holders?${query}`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || `The server answered ${response.status}.`);
      state.data = body;
      state.sorted = Bubble.sortHolders(body.holders);
      state.top = config.top;
      render();
      status(`Live · ${fmtNum.format(body.holders.length)} holders read`);
      if (refresh) state.trends = {};
      loadTrend({ ...config, trend: config.trend || state.trend }, { refresh });
    } catch (error) {
      show(["head", "mapPanel", "trendPanel", "tablePanel"], false);
      message(error.message);
      status("No data", "error");
    } finally {
      state.busy = false;
      $("submit").disabled = false;
    }
  }

  function render() {
    const { data } = state;
    const t = data.token;
    const name = t.symbol ? ticker(t.symbol) : short(data.address);
    $("title").textContent = `${name} holders`;
    $("lede").textContent = `${t.name || "Unnamed token"} on ${data.chain} · ${t.holder_count ? `${fmtNum.format(t.holder_count)} holders in all` : "holder count not given"} · the top ${fmtNum.format(data.max_holders)} are read.`;
    $("logo").hidden = !t.logo;
    if (t.logo) $("logo").src = t.logo;
    $("captured").textContent = `Read ${new Date(data.captured_at).toLocaleString()}`;
    const warn = [data.warning, t.supply ? null : "Birdeye gave no total supply, so shares of supply are not shown."].filter(Boolean).join(" ");
    $("warning").hidden = !warn;
    $("warning").textContent = warn;
    show(["head", "mapPanel", "tablePanel"], true);
    if (!state.sorted.length) {
      message("Birdeye returned no holders for this token.", "info");
    }
    document.querySelectorAll("#view button").forEach((b) => b.classList.toggle("active", Number(b.dataset.top) === state.top));
    draw();
    renderTable();
  }

  function draw() {
    const holders = state.sorted.slice(0, state.top);
    const supply = state.data.token.supply;
    const s = Bubble.summary(holders, supply);
    $("tiles").innerHTML = [
      ["Top 1 holder", pct(s.top1)],
      ["Top 10 holders", pct(s.top10)],
      ["Top 50 holders", pct(s.top50)],
      ["Mapped accounts", fmtNum.format(s.mapped)],
    ].map(([k, v]) => `<div class="tile"><span>${k}</span><b>${v}</b></div>`).join("");
    $("rings").innerHTML = Bubble.ringTotals(holders, supply).map((r) => `<li class="ring-${r.id}"><i></i><span>${r.label} · ranks ${r.from}${r.to === Infinity ? "+" : `–${r.to}`}</span><b>${fmtNum.format(r.count)} · ${pct(r.share)}</b></li>`).join("");

    const wrap = $("mapWrap");
    const canvas = $("map");
    const rect = wrap.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(rect.width * dpr);
    canvas.height = Math.floor(rect.height * dpr);
    state.zoom = 1; state.panX = 0; state.panY = 0;
    state.world = Bubble.layout(holders, supply, rect.width, rect.height);
    paint();
  }

  function paint() {
    const wrap = $("mapWrap");
    const canvas = $("map");
    const ctx = canvas.getContext("2d");
    const rect = wrap.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = rect.width, h = rect.height;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.translate(state.panX + w / 2, state.panY + h / 2);
    ctx.scale(state.zoom, state.zoom);
    ctx.translate(-w / 2, -h / 2);
    ctx.fillStyle = "rgba(0,255,163,0.08)";
    ctx.strokeStyle = "rgba(0,255,163,0.24)";
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, Math.min(w, h) * Bubble.CENTRE_RADIUS, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    state.nodes = state.world.map((n) => {
      ctx.beginPath();
      ctx.fillStyle = n.top ? "rgba(242,201,76,0.86)" : "rgba(0,255,163,0.48)";
      ctx.strokeStyle = n.top ? "rgba(227,231,233,0.5)" : "rgba(0,255,163,0.25)";
      ctx.lineWidth = 1 / state.zoom;
      ctx.arc(n.wx, n.wy, n.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      return { ...n, x: (n.wx - w / 2) * state.zoom + w / 2 + state.panX, y: (n.wy - h / 2) * state.zoom + h / 2 + state.panY, sr: n.r * state.zoom };
    });
    ctx.restore();
  }

  function renderTable() {
    const q = $("search").value.trim().toLowerCase();
    const supply = state.data.token.supply;
    const rows = state.sorted.map((h, i) => ({ h, rank: i + 1 })).filter(({ h }) => !q || (h.owner || "").toLowerCase().includes(q));
    const shown = rows.slice(0, 100);
    $("rows").innerHTML = shown.map(({ h, rank }) => `<tr>
      <td>${rank}</td>
      <td class="mono"><a href="https://birdeyeterminal.com/${esc(state.data.chain)}/wallet-analyzer/${esc(h.owner)}" target="_blank" rel="noreferrer" title="${esc(h.owner)}">${esc(short(h.owner))}</a></td>
      <td>${Bubble.ringOf(rank - 1).label}</td>
      <td class="right">${fmtAmt.format(h.ui_amount)}</td>
      <td class="right">${pct(Bubble.share(Number(h.ui_amount) || 0, supply))}</td>
    </tr>`).join("") || `<tr><td colspan="5">${q ? "No holder matches that search." : "No holders."}</td></tr>`;
    $("tableNote").textContent = rows.length > shown.length ? `Showing 100 of ${fmtNum.format(rows.length)}; search to find the rest.` : "";
  }

  // Holders vs price. One read per token and window; switching back to a window already read redraws it.
  async function loadTrend(config, { refresh = false } = {}) {
    state.trend = config.trend;
    markTrend();
    $("trendPanel").hidden = false;
    const key = `${config.address}|${config.trend}`;
    if (!refresh && state.trends[key]) { drawTrend(state.trends[key]); return; }
    if (state.trendBusy) return;
    state.trendBusy = true;
    markTrend();
    $("trendNote").textContent = "Reading holder history…";
    try {
      const query = new URLSearchParams({ address: config.address, chain: config.chain, trend: config.trend });
      if (refresh) query.set("refresh", "1");
      const response = await fetch(`api/holder-trend?${query}`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || `The server answered ${response.status}.`);
      state.trends[key] = body;
      if (state.data && state.data.address === body.address && state.trend === body.window) drawTrend(body);
    } catch (error) {
      state.trendData = null;
      $("trendTiles").innerHTML = "";
      $("trendChart").innerHTML = "";
      $("trendNote").textContent = `${error.message} Try again with the window buttons.`;
    } finally {
      state.trendBusy = false;
      markTrend();
    }
  }

  function markTrend() {
    document.querySelectorAll("#trendView button").forEach((b) => {
      b.classList.toggle("active", b.dataset.trend === state.trend);
      b.disabled = state.trendBusy;
    });
  }

  function drawTrend(data) {
    state.trendData = data;
    const s = data.summary;
    $("trendTiles").innerHTML = [
      ["Holders now", fmtNum.format(s.holders_end)],
      ["Holder change", `${s.holders_change > 0 ? "+" : ""}${fmtNum.format(s.holders_change)} · ${signed(s.holders_change_pct)}`],
      ["Price now", fmtPrice(s.price_end)],
      ["Price change", signed(s.price_change_pct)],
    ].map(([k, v]) => `<div class="tile"><span>${k}</span><b>${v}</b></div>`).join("");
    const span = data.interval === "1h" ? "hourly points" : "daily points";
    $("trendNote").textContent = [`${data.points.length} ${span}, ${new Date(data.points[0].t * 1000).toLocaleDateString()} to ${new Date(data.points[data.points.length - 1].t * 1000).toLocaleDateString()}. Holder count is Birdeye's count of wallets with a balance.`, data.warning].filter(Boolean).join(" ");
    paintTrend();
  }

  function paintTrend() {
    const data = state.trendData;
    const svg = $("trendChart");
    if (!data) { svg.innerHTML = ""; return; }
    const rect = $("trendWrap").getBoundingClientRect();
    const W = Math.max(320, rect.width), H = rect.height || 280;
    const pad = { l: 58, r: 66, t: 14, b: 26 };
    const pts = data.points;
    const t0 = pts[0].t, t1 = pts[pts.length - 1].t || t0 + 1;
    const x = (t) => pad.l + ((t - t0) / Math.max(1, t1 - t0)) * (W - pad.l - pad.r);
    const range = (vals) => {
      let lo = Math.min(...vals), hi = Math.max(...vals);
      if (lo === hi) { lo -= Math.abs(lo) * 0.01 || 1; hi += Math.abs(hi) * 0.01 || 1; }
      const m = (hi - lo) * 0.08;
      return [lo - m, hi + m];
    };
    const [hLo, hHi] = range(pts.map((p) => p.holders));
    const priced = pts.filter((p) => p.price != null);
    const [pLo, pHi] = priced.length ? range(priced.map((p) => p.price)) : [0, 1];
    const yH = (v) => pad.t + (1 - (v - hLo) / (hHi - hLo)) * (H - pad.t - pad.b);
    const yP = (v) => pad.t + (1 - (v - pLo) / (pHi - pLo)) * (H - pad.t - pad.b);
    const path = (list, y, key) => list.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p[key]).toFixed(1)}`).join("");
    const ticks = [0, 0.25, 0.5, 0.75, 1];
    const grid = ticks.map((f) => {
      const yy = pad.t + f * (H - pad.t - pad.b);
      const hv = hHi - f * (hHi - hLo), pv = pHi - f * (pHi - pLo);
      return `<line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${yy}" y2="${yy}"/>
        <text class="axis" x="${pad.l - 6}" y="${yy + 4}" text-anchor="end">${fmtNum.format(hv)}</text>
        ${priced.length ? `<text class="axis" x="${W - pad.r + 6}" y="${yy + 4}">${fmtPrice(pv)}</text>` : ""}`;
    }).join("");
    const dates = [pts[0], pts[Math.floor(pts.length / 2)], pts[pts.length - 1]].map((p, i) => {
      const d = new Date(p.t * 1000);
      const label = data.interval === "1h" ? d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit" }) : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
      return `<text class="axis" x="${x(p.t)}" y="${H - 8}" text-anchor="${["start", "middle", "end"][i]}">${label}</text>`;
    }).join("");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.innerHTML = `${grid}${dates}
      ${priced.length > 1 ? `<path class="line-price" d="${path(priced, yP, "price")}"/>` : ""}
      <path class="line-holders" d="${path(pts, yH, "holders")}"/>
      <line class="cursor" id="trendCursor" y1="${pad.t}" y2="${H - pad.b}" visibility="hidden"/>`;
    state.trendGeom = { x, pad, W, pts };
  }

  function attachTrend() {
    const wrap = $("trendWrap");
    const tip = $("trendTip");
    wrap.addEventListener("mousemove", (e) => {
      const g = state.trendGeom;
      if (!state.trendData || !g) return;
      const rect = wrap.getBoundingClientRect();
      const mx = ((e.clientX - rect.left) / rect.width) * g.W;
      let best = g.pts[0];
      for (const p of g.pts) if (Math.abs(g.x(p.t) - mx) < Math.abs(g.x(best.t) - mx)) best = p;
      const cursor = $("trendCursor");
      cursor.setAttribute("x1", g.x(best.t)); cursor.setAttribute("x2", g.x(best.t)); cursor.setAttribute("visibility", "visible");
      const when = new Date(best.t * 1000).toLocaleString("en-US", state.trendData.interval === "1h" ? { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" } : { year: "numeric", month: "short", day: "numeric" });
      tip.innerHTML = `<strong>${esc(when)}</strong><span>Holders <b>${fmtNum.format(best.holders)}</b></span><span>Price <b>${fmtPrice(best.price)}</b></span>`;
      tip.style.display = "block";
      const px = (g.x(best.t) / g.W) * rect.width;
      tip.style.left = `${Math.min(px + 12, rect.width - 200)}px`;
      tip.style.top = "12px";
    });
    wrap.addEventListener("mouseleave", () => {
      tip.style.display = "none";
      const cursor = $("trendCursor");
      if (cursor) cursor.setAttribute("visibility", "hidden");
    });
    $("trendView").addEventListener("click", (e) => {
      const button = e.target.closest("button[data-trend]");
      if (!button || !state.data || state.trendBusy) return;
      const config = { address: state.data.address, chain: state.data.chain, top: state.top, trend: button.dataset.trend };
      setUrl(config);
      loadTrend(config);
    });
  }

  function attachMap() {
    const wrap = $("mapWrap");
    const tip = $("tip");
    let drag = null;
    wrap.addEventListener("wheel", (e) => {
      if (!state.world.length) return;
      e.preventDefault();
      const rect = wrap.getBoundingClientRect();
      const mx = e.clientX - rect.left - rect.width / 2, my = e.clientY - rect.top - rect.height / 2;
      const old = state.zoom;
      state.zoom = Math.max(0.3, Math.min(8, old * (e.deltaY > 0 ? 0.9 : 1.1)));
      state.panX = mx - (mx - state.panX) * (state.zoom / old);
      state.panY = my - (my - state.panY) * (state.zoom / old);
      paint();
    }, { passive: false });
    wrap.addEventListener("mousedown", (e) => { drag = { x: e.clientX, y: e.clientY, px: state.panX, py: state.panY }; wrap.classList.add("dragging"); });
    window.addEventListener("mousemove", (e) => {
      if (!drag) return;
      state.panX = drag.px + (e.clientX - drag.x);
      state.panY = drag.py + (e.clientY - drag.y);
      paint();
    });
    window.addEventListener("mouseup", () => { drag = null; wrap.classList.remove("dragging"); });
    wrap.addEventListener("mousemove", (e) => {
      if (drag) { tip.style.display = "none"; return; }
      const rect = wrap.getBoundingClientRect();
      const x = e.clientX - rect.left, y = e.clientY - rect.top;
      const hit = state.nodes.find((n) => Math.hypot(n.x - x, n.y - y) <= n.sr + 4);
      if (!hit) { tip.style.display = "none"; return; }
      tip.innerHTML = `<strong>#${hit.rank} ${esc(short(hit.holder.owner))}</strong><span>Balance <b>${fmtAmt.format(hit.holder.ui_amount)}</b></span><span>Supply <b>${pct(hit.share)}</b></span><span>${Bubble.ringOf(hit.rank - 1).label}</span>`;
      tip.style.display = "block";
      tip.style.left = `${Math.min(x + 14, rect.width - 220)}px`;
      tip.style.top = `${Math.max(8, y - 20)}px`;
    });
    wrap.addEventListener("mouseleave", () => { tip.style.display = "none"; });
  }

  async function start() {
    attachMap();
    attachTrend();
    const resolved = await Inputs.resolve();
    $("preset").innerHTML = `<option value="">Custom</option>${resolved.presets.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join("")}`;
    if (resolved.error) {
      $("address").value = resolved.raw;
      message(resolved.error);
      status("Input not recognised", "error");
    } else {
      const c = resolved.config;
      $("address").value = c.address;
      $("chain").value = c.chain;
      $("preset").value = c.presetId || "";
      if (resolved.warning) message(resolved.warning, "info");
      load(c);
    }

    $("form").addEventListener("submit", (e) => {
      e.preventDefault();
      try {
        const chain = Inputs.validateChain($("chain").value);
        const address = Inputs.validateAddress($("address").value);
        const config = { address, chain, top: state.top, trend: state.trend };
        setUrl(config);
        load(config, { refresh: Boolean(state.data && state.data.address === address) });
      } catch (error) {
        message(error.message);
      }
    });
    $("preset").addEventListener("change", () => {
      const preset = resolved.presets.find((p) => p.id === $("preset").value);
      if (!preset) return;
      $("address").value = preset.inputs.address;
      $("chain").value = preset.inputs.chain || "solana";
      const config = { address: preset.inputs.address, chain: preset.inputs.chain || "solana", top: preset.inputs.top || Bubble.DEFAULT_VIEW, trend: state.trend };
      setUrl(config);
      load(config);
    });
    $("view").addEventListener("click", (e) => {
      const button = e.target.closest("button[data-top]");
      if (!button || !state.data) return;
      state.top = Number(button.dataset.top);
      document.querySelectorAll("#view button").forEach((b) => b.classList.toggle("active", b === button));
      setUrl({ address: state.data.address, chain: state.data.chain, top: state.top, trend: state.trend });
      draw();
    });
    $("search").addEventListener("input", () => state.data && renderTable());
    window.addEventListener("resize", () => { if (state.data) { draw(); paintTrend(); } });
  }

  start();
})();
