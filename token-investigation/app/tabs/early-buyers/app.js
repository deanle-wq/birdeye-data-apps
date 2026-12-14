"use strict";
// Early buyers tab: reads /api/early-buyers for one token and shows the totals,
// the status split and one row per early buyer.
(() => {
  const $ = (id) => document.getElementById(id);
  const fmtNum = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
  const fmtAmt = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
  const fmtUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2 });
  const pct = (v) => (v === null || v === undefined || !Number.isFinite(v) ? "n/a" : `${v.toFixed(2)}%`);
  const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "unknown");
  const ticker = (s) => `$${String(s).replace(/^\$+/, "")}`; // some symbols already start with $ (WIF)
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const utc = (ts) => new Date(ts * 1000).toISOString().replace("T", " ").replace(".000Z", " UTC");
  const after = (s) => (s < 60 ? `+${s}s` : `+${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`);
  const TX = { solana: "https://solscan.io/tx/", bsc: "https://bscscan.com/tx/", base: "https://basescan.org/tx/", ethereum: "https://etherscan.io/tx/" };
  const STATUS = {
    added: { label: "Added more", hint: "holds more than its early buy" },
    holding: { label: "Holding", hint: "holds 99% or more of its early buy" },
    trimmed: { label: "Trimmed", hint: "holds 1% to 99%" },
    exited: { label: "Exited", hint: "holds under 1%" },
    unknown: { label: "Unknown", hint: "balance not checked" },
  };

  const state = { data: null, busy: false };

  function status(text, kind = "ok") {
    $("statusText").textContent = text;
    $("status").className = `status ${kind}`;
  }
  function message(text, kind = "error") {
    $("message").hidden = !text;
    $("message").textContent = text || "";
    $("message").className = `message ${kind}`;
  }
  function show(visible) {
    ["head", "summaryPanel", "tablePanel"].forEach((id) => { $(id).hidden = !visible; });
  }

  function formConfig() {
    return Inputs.validate({ address: $("address").value, chain: $("chain").value, mode: $("mode").value, n: $("n").value, from: state.from });
  }
  function fillForm(c) {
    $("address").value = c.address;
    $("chain").value = c.chain;
    $("mode").value = c.mode;
    $("n").value = c.n;
    $("n").max = Inputs.LIMITS[c.mode].max;
    $("preset").value = c.presetId || "";
    state.from = c.from || null;
  }
  function setUrl(c) {
    const p = new URLSearchParams({ address: c.address, chain: c.chain, mode: c.mode, n: String(c.n) });
    if (c.from) p.set("from", String(c.from));
    history.replaceState(null, "", `?${p}`);
  }

  async function load(c, { refresh = false } = {}) {
    if (state.busy) return;
    state.busy = true;
    $("submit").disabled = true;
    message("");
    status("Reading early trades…", "busy");
    try {
      const q = new URLSearchParams({ address: c.address, chain: c.chain, mode: c.mode, n: String(c.n) });
      if (c.from) q.set("from", String(c.from));
      if (refresh) q.set("refresh", "1");
      const response = await fetch(`api/early-buyers?${q}`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || `The server answered ${response.status}.`);
      state.data = body;
      render();
      status(`Live · ${body.calls.birdeye} Birdeye calls`);
    } catch (error) {
      show(false);
      message(error.message);
      status("No data", "error");
    } finally {
      state.busy = false;
      $("submit").disabled = false;
    }
  }

  function render() {
    const d = state.data;
    const t = d.token;
    const s = d.summary;
    const name = t.symbol ? ticker(t.symbol) : short(d.address);
    $("title").textContent = `${name}: do the first ${d.mode === "minutes" ? `${d.n} minutes' buyers` : `${d.n} buyers`} still hold?`;
    const startLabel = d.window.start_source === "input" ? "Window starts" : "Created";
    $("lede").textContent = `${t.name || "Unnamed token"} on ${d.chain} · ${startLabel} ${utc(d.window.start)} · ${d.mode === "minutes" ? `buys up to ${utc(d.window.end)}` : `buys read up to ${utc(d.window.scanned_to)}`}.`;
    $("logo").hidden = !t.logo;
    if (t.logo) $("logo").src = t.logo;

    $("tiles").innerHTML = [
      ["Early buyers", fmtNum.format(s.wallets), `${fmtNum.format(s.checked)} checked`],
      ["Bought", pct(s.bought_pct), `of supply · ${s.bought_usd ? fmtUsd.format(s.bought_usd) : "n/a"} spent`],
      ["Still holding", `${fmtNum.format(s.still_holding)} / ${fmtNum.format(s.checked)}`, "wallets with all of it or more"],
      ["Kept of their buy", pct(s.kept_of_bought_pct), "same wallets, capped at what each bought"],
      ["Held now", pct(s.now_pct), `of supply · ${s.now_usd !== null ? fmtUsd.format(s.now_usd) : "n/a"}`],
    ].map(([k, v, sub]) => `<div class="tile"><span>${k}</span><b>${v}</b><em>${sub}</em></div>`).join("");

    const total = s.wallets || 1;
    $("bar").innerHTML = Object.keys(STATUS).filter((k) => s.counts[k]).map((k) => `<i class="st-${k}" style="width:${(s.counts[k] / total) * 100}%" title="${STATUS[k].label}: ${s.counts[k]}"></i>`).join("");
    $("legend").innerHTML = Object.entries(STATUS).map(([k, v]) => `<li class="st-${k}"><i></i>${v.label} <b>${fmtNum.format(s.counts[k])}</b> <span>${v.hint}</span></li>`).join("");
    const notes = [...d.notes];
    if (d.buyer_source === "rpc") notes.push("Buyers from Transfer logs: amounts are tokens received from a contract (pool, curve or router), not priced trades.");
    $("notes").innerHTML = notes.map((n) => `<li>${esc(n)}</li>`).join("");
    $("notes").hidden = !notes.length;
    $("rpcNote").textContent = d.balance_source === "rpc" || d.buyer_source === "rpc" ? " · balances by RPC balanceOf" : "";
    $("captured").textContent = `Read ${new Date(d.captured_at).toLocaleString()}`;
    show(true);
    renderRows();
  }

  function renderRows() {
    const d = state.data;
    const filter = $("filter").value;
    const rows = d.wallets.filter((w) => !filter || w.status === filter);
    const tx = TX[d.chain];
    $("rows").innerHTML = rows.map((w) => `<tr>
      <td>${w.rank}</td>
      <td class="mono"><a href="https://birdeyeterminal.com/${esc(d.chain)}/wallet-analyzer/${esc(w.address)}" target="_blank" rel="noreferrer" title="${esc(w.address)}">${esc(short(w.address))}</a></td>
      <td>${w.first_tx && tx ? `<a href="${tx}${esc(w.first_tx)}" target="_blank" rel="noreferrer">${after(w.first_ts - d.window.start)}</a>` : after(w.first_ts - d.window.start)}</td>
      <td class="right">${fmtNum.format(w.buys)}</td>
      <td class="right">${fmtAmt.format(w.bought)}</td>
      <td class="right">${pct(w.bought_pct)}</td>
      <td class="right">${w.now === null ? "n/a" : fmtAmt.format(w.now)}</td>
      <td class="right">${pct(w.now_pct)}</td>
      <td><span class="chip st-${w.status}">${STATUS[w.status].label}</span></td>
    </tr>`).join("") || `<tr><td colspan="9">No wallet with that status.</td></tr>`;
  }

  async function start() {
    const resolved = await Inputs.resolve();
    $("preset").innerHTML = `<option value="">Custom</option>${resolved.presets.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join("")}`;
    if (resolved.error) {
      $("address").value = resolved.raw;
      message(resolved.error);
      status("Input not recognised", "error");
    } else {
      fillForm(resolved.config);
      if (resolved.warning) message(resolved.warning, "info");
      load(resolved.config);
    }

    $("form").addEventListener("submit", (e) => {
      e.preventDefault();
      try {
        const c = formConfig();
        setUrl(c);
        const same = state.data && state.data.address === c.address && state.data.mode === c.mode && state.data.n === c.n;
        load(c, { refresh: Boolean(same) });
      } catch (error) {
        message(error.message);
      }
    });
    $("mode").addEventListener("change", () => {
      const mode = $("mode").value;
      $("n").max = Inputs.LIMITS[mode].max;
      $("n").value = Inputs.LIMITS[mode].default;
    });
    $("address").addEventListener("input", () => { state.from = null; $("preset").value = ""; });
    $("preset").addEventListener("change", () => {
      const preset = resolved.presets.find((p) => p.id === $("preset").value);
      if (!preset) return;
      const c = { ...Inputs.validate(preset.inputs), presetId: preset.id };
      fillForm(c);
      setUrl(c);
      load(c);
    });
    $("filter").addEventListener("change", () => state.data && renderRows());
  }

  start();
})();
