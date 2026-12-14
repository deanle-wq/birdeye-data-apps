"use strict";
// Token Profile page. Reads inputs (inputs.js), calls /api/profile and /api/chart, renders.
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const isNum = (v) => typeof v === "number" && Number.isFinite(v);
  const usd = (v, compact = true) => {
    if (!isNum(v)) return "N/A";
    if (!compact || Math.abs(v) < 1000) return price(v);
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2 }).format(v);
  };
  function price(v) {
    if (!isNum(v)) return "N/A";
    const abs = Math.abs(v);
    const digits = abs >= 1 ? 2 : abs === 0 ? 2 : Math.min(12, Math.ceil(-Math.log10(abs)) + 3);
    return `$${v.toLocaleString("en-US", { minimumFractionDigits: Math.min(2, digits), maximumFractionDigits: digits })}`;
  }
  const count = (v) => (isNum(v) ? new Intl.NumberFormat("en-US", { notation: v >= 1e6 ? "compact" : "standard", maximumFractionDigits: 2 }).format(v) : "N/A");
  const pct = (v) => (isNum(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(2)}%` : "N/A");
  const tone = (v) => (isNum(v) ? (v >= 0 ? "pos" : "neg") : "");
  const short = (a) => (a && a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a || "");
  const ticker = (s) => `$${String(s).replace(/^\$+/, "")}`; // some symbols already start with $ (WIF)

  let config = null;
  let multiplier = 1; // Scaled UI tokens: OHLCV is raw, overview is per UI token
  let busy = false;
  const charts = new Map(); // range -> chart payload, so a range seen once is not fetched again

  async function getJSON(url) {
    const response = await fetch(url);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `Request failed (HTTP ${response.status}).`);
    return body;
  }

  function setStatus(text) { $("status").textContent = text; }
  function showError(text) { $("error").textContent = text || ""; $("error").hidden = !text; }
  function showWarning(text) { $("warning").textContent = text || ""; $("warning").hidden = !text; }

  function stat(label, value, cls = "", note = "") {
    return `<div class="stat"><span>${esc(label)}</span><strong class="${cls}">${esc(value)}</strong>${note ? `<small>${esc(note)}</small>` : ""}</div>`;
  }

  function renderProfile(data) {
    const o = data.overview;
    const split = config.split || 1;
    const p = isNum(o.price) ? o.price / split : null;
    $("result").hidden = false;
    $("logo").src = o.logo || "assets/logos/Birdeye_Data_Logomark_Light.svg";
    $("logo").onerror = () => { $("logo").src = "assets/logos/Birdeye_Data_Logomark_Light.svg"; };
    $("name").textContent = `${o.name || "Unknown token"}${o.symbol ? ` · ${ticker(o.symbol)}` : ""}`;
    $("caption").textContent = `${data.chain} · ${data.address}`;
    document.title = `${o.symbol ? ticker(o.symbol) : "Token"} · Token Profile`;
    const terminal = `https://birdeyeterminal.com/${encodeURIComponent(data.chain)}/token/${encodeURIComponent(data.address)}`;
    $("links").innerHTML = [`<a href="${esc(terminal)}" target="_blank" rel="noreferrer">Birdeye Terminal ↗</a>`]
      .concat(Object.entries(o.links || {}).map(([k, url]) => `<a href="${esc(url)}" target="_blank" rel="noreferrer">${esc(k)} ↗</a>`)).join("");

    const ratio = isNum(o.buys_24h) && isNum(o.sells_24h) && o.sells_24h > 0 ? o.buys_24h / o.sells_24h : null;
    multiplier = data.multiplier || 1;
    const supply = isNum(o.supply) ? o.supply * split * multiplier : null;
    const scaledNote = data.scaled_ui ? `Scaled UI token (×${multiplier})` : "";
    $("stats").innerHTML = [
      stat(split !== 1 ? `Price (÷${split})` : "Price", price(p)),
      stat("24h change", pct(o.change_24h), tone(o.change_24h)),
      stat("Market cap", usd(o.market_cap), "", data.scaled_ui ? "Birdeye: price × raw supply" : ""),
      stat("FDV", usd(o.fdv)),
      stat("Liquidity", usd(o.liquidity)),
      stat("Holders", count(o.holders)),
      stat("24h volume", usd(o.volume_24h)),
      stat("24h buys / sells", ratio ? `${ratio.toFixed(2)}x` : "N/A", "", isNum(o.buys_24h) ? `${count(o.buys_24h)} / ${count(o.sells_24h)} trades` : ""),
      stat(split !== 1 ? `Supply (×${split})` : "Supply", count(supply), "", scaledNote),
      stat("24h wallets", count(o.wallets_24h)),
    ].join("");

    const showValuation = split !== 1 || config.shares || config.mark;
    $("valuationCard").hidden = !showValuation;
    if (showValuation) {
      const implied = p && config.shares ? p * config.shares : null;
      const premium = p && config.mark ? ((p - config.mark) / config.mark) * 100 : null;
      $("valuationNote").textContent = split !== 1 ? `one token = 1/${split} share` : "";
      $("valuation").innerHTML = [
        stat("Price per share", price(p)),
        config.shares ? stat("Implied value", usd(implied), "", `${count(config.shares)} shares`) : "",
        config.mark ? stat("Mark price", price(config.mark)) : "",
        config.mark ? stat("Premium to mark", pct(premium), tone(premium)) : "",
        config.shares && config.mark ? stat("Value at mark", usd(config.mark * config.shares)) : "",
      ].join("");
    }

    $("securityNote").textContent = data.security_note || "";
    $("flags").innerHTML = (data.security || []).map((f) => {
      const value = f.value.length > 20 && /^[0-9a-zA-Z]+$/.test(f.value) ? short(f.value) : f.value;
      return `<div class="flag ${esc(f.level)}" title="${esc(f.value)}"><span>${esc(f.label)}</span><b>${esc(value)}</b></div>`;
    }).join("");

    const markets = data.markets;
    $("marketsNote").textContent = data.markets_note || (markets ? `top ${markets.items.length} by liquidity of ${count(markets.total)}` : "");
    $("markets").innerHTML = markets?.items.length
      ? markets.items.map((m) => `<tr><td>${esc(m.name || "Pool")}<br><span class="muted mono">${esc(short(m.address))}</span></td><td>${esc(m.source || "Unknown")}</td><td class="num">${usd(m.liquidity)}</td><td class="num">${usd(m.volume_24h)}</td></tr>`).join("")
      : `<tr><td colspan="4" class="muted">No markets returned.</td></tr>`;
    $("asOf").textContent = `Loaded ${new Date(data.as_of).toLocaleString()}.`;
  }

  function renderChart(payload) {
    const svg = $("chart");
    const split = config.split || 1;
    const pts = payload.points.map((p) => ({ t: p.t, y: p.c / split / multiplier }));
    $("chartNote").textContent = `${payload.candle} candles, close${multiplier !== 1 ? ` ÷ ${multiplier} (Scaled UI)` : ""}${split !== 1 ? ` ÷ ${split}` : ""}`;
    if (pts.length < 2) {
      svg.innerHTML = `<text x="50%" y="130" text-anchor="middle">No price history returned for this range.</text>`;
      return;
    }
    // viewBox follows the drawn width so labels are never stretched.
    const W = Math.max(300, Math.round(svg.getBoundingClientRect().width) || 800), H = 260, L = 8, R = 8, T = 18, B = 22;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
    const ys = pts.map((p) => p.y);
    const lo = Math.min(...ys), hi = Math.max(...ys);
    const span = hi - lo || hi || 1;
    const x = (t) => L + ((t - t0) / (t1 - t0 || 1)) * (W - L - R);
    const y = (v) => T + (1 - (v - lo) / span) * (H - T - B);
    const line = pts.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.y).toFixed(1)}`).join("");
    const area = `${line}L${x(t1).toFixed(1)},${H - B}L${x(t0).toFixed(1)},${H - B}Z`;
    const day = (t) => new Date(t * 1000).toLocaleString([], payload.range === "1D" ? { hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric" });
    svg.innerHTML = `
      <line class="grid-line" x1="${L}" x2="${W - R}" y1="${y(hi)}" y2="${y(hi)}"/>
      <line class="grid-line" x1="${L}" x2="${W - R}" y1="${y(lo)}" y2="${y(lo)}"/>
      <path class="area" d="${area}"/><path class="line" d="${line}" vector-effect="non-scaling-stroke"/>
      <text x="${W - R}" y="${y(hi) - 4}" text-anchor="end">high ${esc(price(hi))}</text>
      <text x="${W - R}" y="${y(lo) - 4}" text-anchor="end">low ${esc(price(lo))}</text>
      <text x="${L}" y="${H - 4}">${esc(day(t0))}</text>
      <text x="${W - R}" y="${H - 4}" text-anchor="end">${esc(day(t1))}</text>`;
  }

  async function loadChart(rangeId) {
    document.querySelectorAll("#ranges button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.range === rangeId)));
    if (charts.has(rangeId)) return renderChart(charts.get(rangeId));
    const q = new URLSearchParams({ address: config.address, chain: config.chain, range: rangeId });
    const payload = await getJSON(`api/chart?${q}`);
    charts.set(rangeId, payload);
    if (config.range === rangeId) renderChart(payload);
  }

  async function load() {
    if (busy) return;
    busy = true;
    $("load").disabled = true;
    setStatus("Loading…");
    showError("");
    try {
      const q = new URLSearchParams({ address: config.address, chain: config.chain });
      const [profile] = await Promise.all([
        getJSON(`api/profile?${q}`),
        loadChart(config.range).catch((e) => { $("chart").innerHTML = `<text x="50%" y="130" text-anchor="middle">${esc(e.message)}</text>`; }),
      ]);
      renderProfile(profile);
      // drawn again now the section is visible, so the chart takes its real width
      if (charts.has(config.range)) renderChart(charts.get(config.range));
      setStatus(`Live · ${new Date().toLocaleTimeString()}`);
    } catch (error) {
      $("result").hidden = true;
      showError(error.message);
      setStatus("Error");
    } finally {
      busy = false;
      $("load").disabled = false;
    }
  }

  function fillForm(state) {
    $("chain").innerHTML = Inputs.CHAINS.map((c) => `<option value="${c}">${c}</option>`).join("");
    $("preset").innerHTML = `<option value="">(custom)</option>` + state.presets.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join("");
    $("ranges").innerHTML = Inputs.RANGES.map((r) => `<button type="button" data-range="${r}" aria-pressed="false">${r}</button>`).join("");
    if (state.config) {
      $("address").value = state.config.address;
      $("chain").value = state.config.chain;
      $("preset").value = state.config.presetId || "";
    } else {
      const params = new URLSearchParams(location.search);
      $("address").value = params.get("address") || "";
      if (Inputs.CHAINS.includes(params.get("chain"))) $("chain").value = params.get("chain");
    }
  }

  function navigate(params) {
    history.replaceState(null, "", `?${params}`);
    start();
  }

  $("form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (busy) return;
    const params = new URLSearchParams({ address: $("address").value.trim(), chain: $("chain").value });
    navigate(params);
  });
  $("preset").addEventListener("change", () => {
    if ($("preset").value) navigate(new URLSearchParams({ preset: $("preset").value }));
  });
  $("ranges").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-range]");
    if (!button || !config || button.dataset.range === config.range) return;
    config.range = button.dataset.range;
    const params = new URLSearchParams(location.search);
    params.set("range", config.range);
    history.replaceState(null, "", `?${params}`);
    loadChart(config.range).catch((e) => { $("chart").innerHTML = `<text x="50%" y="130" text-anchor="middle">${esc(e.message)}</text>`; });
  });

  async function start() {
    const state = await Inputs.resolve();
    fillForm(state);
    showWarning(state.warning);
    charts.clear();
    multiplier = 1;
    if (!state.config) {
      $("result").hidden = true;
      showError(state.error);
      setStatus("Input not recognised");
      return;
    }
    config = state.config;
    const server = await getJSON("api/config").catch(() => ({ has_key: false }));
    if (!server.has_key) {
      showError("This deployment has no BIRDEYE_API_KEY, so it cannot load market data. Add the key to the server environment.");
      setStatus("No API key");
      return;
    }
    await load();
  }

  start();
})();
