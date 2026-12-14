"use strict";
// Top Traders PnL page. Reads inputs (inputs.js), calls /api/traders (and /api/wallet), renders.
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const isNum = (v) => typeof v === "number" && Number.isFinite(v);
  const usd = (v) => {
    if (!isNum(v)) return "—";
    if (Math.abs(v) < 0.005) v = 0; // no "-$0.00"
    const opts = Math.abs(v) >= 100_000 ? { notation: "compact", maximumFractionDigits: 2 } : { maximumFractionDigits: 2 };
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", ...opts }).format(v);
  };
  const pct = (v) => (isNum(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(1)}%` : "—");
  const tone = (v) => (isNum(v) && Math.abs(v) >= 0.005 ? (v > 0 ? "pos" : "neg") : "");
  const short = (a) => (a && a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a || "");
  const ticker = (s) => `$${String(s).replace(/^\$+/, "")}`; // some symbols already start with $ (WIF)
  const BOT_RX = /bot|mev|sandwich|sniper/i; // source app.js:345-349

  let config = null;
  let board = null;
  let busy = false;
  let lookupId = 0;

  async function getJSON(url) {
    const response = await fetch(url);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `Request failed (HTTP ${response.status}).`);
    return body;
  }
  const setStatus = (text) => { $("status").textContent = text; };
  const showError = (text) => { $("error").textContent = text || ""; $("error").hidden = !text; };
  const showWarning = (text) => { $("warning").textContent = text || ""; $("warning").hidden = !text; };
  const stat = (label, value, cls = "", note = "") => `<div class="stat"><span>${esc(label)}</span><strong class="${cls}">${esc(value)}</strong>${note ? `<small>${esc(note)}</small>` : ""}</div>`;
  const walletUrl = (w) => `https://birdeyeterminal.com/${encodeURIComponent(config.chain)}/wallet-analyzer/${encodeURIComponent(w)}`;

  const valueOf = (t, key) => {
    if (key === "rank") return -t.rank;
    if (["total", "realized", "unrealized"].includes(key)) return t.pnl?.[key] ?? null;
    return t[key] ?? null;
  };

  function renderSummary() {
    const t = board.token || {};
    $("result").hidden = false;
    $("logo").src = t.logo || "assets/logos/Birdeye_Data_Logomark_Light.svg";
    $("logo").onerror = () => { $("logo").src = "assets/logos/Birdeye_Data_Logomark_Light.svg"; };
    $("name").textContent = t.symbol ? `${t.name || t.symbol} · ${ticker(t.symbol)}` : "Top traders";
    $("caption").textContent = `${board.chain} · ${board.address}`;
    document.title = `${t.symbol ? ticker(t.symbol) : "Token"} · Top Traders PnL`;

    const withPnl = board.traders.filter((x) => isNum(x.pnl?.total));
    const winners = withPnl.filter((x) => x.pnl.total > 0);
    const losers = withPnl.filter((x) => x.pnl.total < 0);
    const net = withPnl.reduce((s, x) => s + x.pnl.total, 0);
    const best = withPnl.reduce((a, x) => (!a || x.pnl.total > a.pnl.total ? x : a), null);
    const worst = withPnl.reduce((a, x) => (!a || x.pnl.total < a.pnl.total ? x : a), null);
    const sortLabel = { volume: "volume", trade: "trades", total_pnl: "total PnL", realized_pnl: "realized PnL", unrealized_pnl: "unrealized PnL" }[board.sort_by];
    $("stats").innerHTML = [
      stat("Traders loaded", String(board.traders.length), "", `${board.sort_type === "asc" ? "bottom" : "top"} by ${sortLabel}, ${board.time_frame}`),
      stat("With token PnL", String(withPnl.length)),
      stat("In profit / loss", `${winners.length} / ${losers.length}`),
      stat("Sum of total PnL", usd(net), tone(net), "these wallets only"),
      stat("Best wallet", best ? usd(best.pnl.total) : "—", best ? tone(best.pnl.total) : "", best ? short(best.wallet) : ""),
      stat("Worst wallet", worst ? usd(worst.pnl.total) : "—", worst ? tone(worst.pnl.total) : "", worst ? short(worst.wallet) : ""),
    ].join("");
    $("pnlNote").textContent = board.pnl_note || "";
    $("pnlNote").hidden = !board.pnl_note;
    $("asOf").textContent = `Loaded ${new Date(board.as_of).toLocaleString()}.`;
  }

  function renderTable() {
    const view = $("view").value;
    const key = $("tableSort").value;
    let rows = board.traders;
    if ($("hideBots").checked) rows = rows.filter((t) => !t.tags.some((tag) => BOT_RX.test(tag)));
    if (view === "gainers") rows = rows.filter((t) => (t.pnl?.total ?? 0) > 0);
    if (view === "losers") rows = rows.filter((t) => (t.pnl?.total ?? 0) < 0);
    const asc = view === "losers" && key !== "rank";
    rows = [...rows].sort((a, b) => {
      const av = valueOf(a, key), bv = valueOf(b, key);
      if (av === null && bv === null) return a.rank - b.rank;
      if (av === null) return 1;
      if (bv === null) return -1;
      return asc ? av - bv : bv - av;
    });
    $("tableNote").textContent = `${rows.length} shown`;
    $("rows").innerHTML = rows.length ? rows.map((t) => {
      const p = t.pnl || {};
      const tags = t.tags.slice(0, 2).map((tag) => `<span class="tag">${esc(tag)}</span>`).join("");
      return `<tr>
        <td class="mono">${t.rank}</td>
        <td><a class="mono" href="${esc(walletUrl(t.wallet))}" target="_blank" rel="noreferrer" title="${esc(t.wallet)}">${esc(short(t.wallet))}</a>${tags}
          <button type="button" class="link" data-wallet="${esc(t.wallet)}" aria-label="Check wallet ${esc(t.wallet)}">check</button></td>
        <td class="num">${usd(t.volume_usd)}</td>
        <td class="num">${isNum(t.buys) ? t.buys : "—"} / ${isNum(t.sells) ? t.sells : "—"}</td>
        <td class="num ${tone(t.window_pnl)}">${usd(t.window_pnl)}</td>
        <td class="num ${tone(p.realized)}">${usd(p.realized)}</td>
        <td class="num ${tone(p.unrealized)}">${usd(p.unrealized)}</td>
        <td class="num ${tone(p.total)}"><b>${usd(p.total)}</b></td>
        <td class="num ${tone(p.total_percent)}">${pct(p.total_percent)}</td>
        <td class="num">${usd(p.invested)}</td>
      </tr>`;
    }).join("") : `<tr><td colspan="10" class="muted">${board.traders.length ? "No wallets match this filter." : `Birdeye returned no traders for this token in the last ${esc(board.time_frame)}. Try a longer window.`}</td></tr>`;
  }

  async function load() {
    if (busy) return;
    busy = true;
    $("load").disabled = true;
    setStatus("Loading…");
    showError("");
    try {
      const q = new URLSearchParams({ address: config.address, chain: config.chain, time_frame: config.time_frame, sort_by: config.sort_by, sort_type: config.sort_type, limit: String(config.limit) });
      board = await getJSON(`api/traders?${q}`);
      board.traders.forEach((t, i) => { t.rank = i + 1; });
      if (config.sort_by === "realized_pnl") $("tableSort").value = "realized";
      else if (config.sort_by === "unrealized_pnl") $("tableSort").value = "unrealized";
      else if (config.sort_by === "volume" || config.sort_by === "trade") $("tableSort").value = "rank";
      else $("tableSort").value = "total";
      $("view").value = config.sort_type === "asc" && config.sort_by.endsWith("pnl") ? "losers" : "all";
      renderSummary();
      renderTable();
      setStatus(`Live · ${new Date().toLocaleTimeString()}`);
      if (config.wallet) lookup(config.wallet);
    } catch (error) {
      $("result").hidden = true;
      showError(error.message);
      setStatus("Error");
    } finally {
      busy = false;
      $("load").disabled = false;
    }
  }

  async function lookup(raw) {
    const box = $("walletResult");
    let wallet;
    try {
      wallet = Inputs.address(raw, config.chain, "wallet");
    } catch (problem) {
      box.innerHTML = `<p class="muted">${esc(problem.message)}</p>`;
      return;
    }
    $("wallet").value = wallet;
    const id = ++lookupId;
    $("walletButton").disabled = true;
    box.innerHTML = `<p class="muted">Checking ${esc(short(wallet))}…</p>`;
    try {
      const q = new URLSearchParams({ address: config.address, chain: config.chain, wallet });
      const data = await getJSON(`api/wallet?${q}`);
      if (id !== lookupId) return;
      const p = data.pnl;
      if (!p || !p.trades) {
        box.innerHTML = `<p class="muted">Birdeye returned no trades of this token for <a class="mono" href="${esc(walletUrl(wallet))}" target="_blank" rel="noreferrer">${esc(short(wallet))}</a>. That is not a confirmed zero PnL.</p>`;
        return;
      }
      box.innerHTML = `<p><a class="mono" href="${esc(walletUrl(wallet))}" target="_blank" rel="noreferrer">${esc(wallet)} ↗</a></p>
        <div class="grid">${[
          stat("Total PnL", usd(p.total), tone(p.total), pct(p.total_percent)),
          stat("Realized", usd(p.realized), tone(p.realized)),
          stat("Unrealized", usd(p.unrealized), tone(p.unrealized)),
          stat("Invested", usd(p.invested)),
          stat("Sold", usd(p.sold)),
          stat("Trades", String(p.trades), "", `${p.buys ?? "—"} buys / ${p.sells ?? "—"} sells`),
        ].join("")}</div>`;
    } catch (error) {
      if (id === lookupId) box.innerHTML = `<p class="neg">${esc(error.message)}</p>`;
    } finally {
      if (id === lookupId) $("walletButton").disabled = false;
    }
  }

  function fillForm(state) {
    const opt = (list) => list.map((v) => `<option value="${v}">${v}</option>`).join("");
    $("chain").innerHTML = opt(Inputs.CHAINS);
    $("time_frame").innerHTML = opt(Inputs.TIME_FRAMES);
    $("limit").innerHTML = opt([10, 20, 30, 50, 100]);
    $("preset").innerHTML = `<option value="">(custom)</option>` + state.presets.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join("");
    const c = state.config;
    if (!c) {
      const params = new URLSearchParams(location.search);
      $("address").value = params.get("address") || "";
      return;
    }
    $("address").value = c.address;
    $("chain").value = c.chain;
    $("time_frame").value = c.time_frame;
    $("sort_by").value = c.sort_by;
    $("sort_type").value = c.sort_type;
    if (![...$("limit").options].some((o) => o.value === String(c.limit))) $("limit").insertAdjacentHTML("beforeend", `<option value="${c.limit}">${c.limit}</option>`);
    $("limit").value = String(c.limit);
    $("preset").value = c.presetId || "";
  }

  function navigate(params) {
    history.replaceState(null, "", `?${params}`);
    start();
  }

  $("form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (busy) return;
    navigate(new URLSearchParams({
      address: $("address").value.trim(), chain: $("chain").value, time_frame: $("time_frame").value,
      sort_by: $("sort_by").value, sort_type: $("sort_type").value, limit: $("limit").value,
    }));
  });
  $("preset").addEventListener("change", () => { if ($("preset").value) navigate(new URLSearchParams({ preset: $("preset").value })); });
  ["view", "tableSort", "hideBots"].forEach((id) => $(id).addEventListener("change", () => board && renderTable()));
  $("walletForm").addEventListener("submit", (event) => { event.preventDefault(); if (config) lookup($("wallet").value); });
  $("rows").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-wallet]");
    if (!button) return;
    lookup(button.dataset.wallet);
    $("walletForm").scrollIntoView({ behavior: "smooth", block: "center" });
  });

  async function start() {
    const state = await Inputs.resolve();
    fillForm(state);
    showWarning(state.warning);
    $("walletResult").innerHTML = "";
    if (!state.config) {
      $("result").hidden = true;
      showError(state.error);
      setStatus("Input not recognised");
      return;
    }
    config = state.config;
    const server = await getJSON("api/config").catch(() => ({ has_key: false }));
    if (!server.has_key) {
      showError("This deployment has no BIRDEYE_API_KEY, so it cannot load traders. Add the key to the server environment.");
      setStatus("No API key");
      return;
    }
    await load();
  }

  start();
})();
