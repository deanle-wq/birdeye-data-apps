/* Phase Watch front end. Two views on one page:
   - Tag a token: /api/tag for the addresses entered (phase-tags library, four reads per token);
   - Alert feed:  /api/feed for trending tokens in a market-cap range.
   Both render the same alert list, token board, method tables and 30-day detail chart. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const POLL_MS = 5 * 60 * 1000; // the feed refreshes on its own; the tag view runs on demand
  const TERMINAL = (chain, a) => `https://birdeyeterminal.com/${chain}/token/${a}`;
  const HATCH = new Set(["FOMO", "RUG_NOW"]);
  const FAMILY_NAME = { rising: "Rising", pause: "Pause", falling: "Falling", dead: "Dead" };
  const RISK_NAME = { high: "High risk", watch: "Elevated", info: "Normal" };
  const FLAG_NAME = { churn: "Churn", blowoff: "Blow-off", deep: "−95% from ATH", rug_severe: "Rug ≥ 90%", crash: "Crash 60–90%" };
  const ENDPOINTS = {
    tag: [["Price and market cap", "/defi/v3/token/market-data"], ["Token age", "/defi/token_creation_info"], ["Price and volume", "/defi/v3/ohlcv"], ["LP check", "/defi/v3/liquidity/history/token"]],
    feed: [["Trending tokens", "/defi/token_trending"], ["Token age", "/defi/token_creation_info"], ["Price and volume", "/defi/v3/ohlcv"], ["LP check", "/defi/v3/liquidity/history/token"]],
  };
  const state = {
    view: "feed", presets: [], labels: new Map(), presetId: null,
    inputs: { tag: null, feed: null }, results: { tag: null, feed: null }, keys: { tag: null, feed: null },
    data: null, alertRisk: "all", alertLimit: 12, family: "all", group: "all", openToken: null, loading: false,
  };

  /* ── formatting ── */
  const usd = (v) => {
    if (v == null || !Number.isFinite(v)) return "N/A";
    const a = Math.abs(v);
    const s = a >= 1e9 ? `${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M` : a >= 1e3 ? `${(a / 1e3).toFixed(0)}K` : a.toFixed(0);
    return `${v < 0 ? "−" : ""}$${s}`;
  };
  const usdRound = (v) => usd(v).replace(/\.0([KMB])$/, "$1"); // "$50M", not "$50.0M", for input echoes
  const usdInput = (v) => (v >= 1e9 && v % 1e7 === 0 ? `${v / 1e9}B` : v >= 1e6 && v % 1e4 === 0 ? `${v / 1e6}M` : v >= 1e3 && v % 10 === 0 ? `${v / 1e3}K` : String(v));
  const pct = (v, digits = 0) => (v == null || !Number.isFinite(v) ? "N/A" : `${(v * 100).toFixed(digits)}%`);
  const signed = (v) => (v == null || !Number.isFinite(v) ? "N/A" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(Math.abs(v) >= 100 ? 0 : 1)}%`);
  const int = (v) => Math.round(v).toLocaleString("en-US");
  const clock = (ts) => new Date(ts * 1000).toLocaleString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
  const dayClock = (ts) => new Date(ts * 1000).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
  const ago = (ts, now) => {
    const m = Math.max(0, Math.round((now - ts) / 60));
    return m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)} days ago`;
  };
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "local time";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const shortAddr = (a) => `${a.slice(0, 4)}…${a.slice(-4)}`;
  const sym = (t) => state.labels.get(t.address) || t.symbol || shortAddr(t.address);

  /* ── small builders ── */
  const fam = (code) => state.data.phases[code]?.family || "dead";
  const phasePill = (code, wave) => `<span class="phase ${fam(code)}"><i aria-hidden="true"></i>${esc(state.data.phases[code]?.name || code)}${wave && code !== "DEAD" ? `<span class="muted">· wave ${wave}</span>` : ""}</span>`;
  const riskPill = (p) => `<span class="risk ${p}">${RISK_NAME[p]}</span>`;
  const flagTitle = (f) => ({
    churn: "24h volume at or above market cap", blowoff: "Up 200% or more in 24 hours", deep: "95% or more under the all-time high",
    rug_severe: "Fell 90% or more within one hour", crash: "Fell 60–90% within one hour",
  }[f] || f);
  const flagTags = (flags = [], lp) => {
    const out = flags.map((f) => `<span class="tag" title="${esc(flagTitle(f))}">${esc(FLAG_NAME[f] || f)}</span>`);
    if (lp?.status === "pulled") out.push(`<span class="tag separate" title="Liquidity fell further than price explains in the last ${lp.minutes} minutes">LP pulled</span>`);
    if (lp?.status === "added") out.push(`<span class="tag" title="Liquidity rose further than price explains in the last ${lp.minutes} minutes">LP added</span>`);
    return out.join("");
  };
  function logo(t, size = 28) {
    const ph = `<span class="logo ph" style="width:${size}px;height:${size}px" aria-hidden="true">${esc(sym(t).slice(0, 2).toUpperCase())}</span>`;
    if (!t.logo) return ph;
    return `<img class="logo" src="${esc(t.logo)}" alt="" width="${size}" height="${size}" loading="lazy" referrerpolicy="no-referrer" onerror="this.outerHTML=this.dataset.ph" data-ph="${esc(ph)}">`;
  }
  function oddsLine(t, short = false) {
    if (!t.tested) return "Older than 90 days: this label comes from the last 30 days only, and the backtest has no odds for tokens this old.";
    if (!t.odds?.odds) return "";
    const o = t.odds.odds, b = t.odds.baseline;
    if (short) return `In past data (${esc(t.odds.scope)}), price halved within 24h in <b>${pct(o.halved_24h)}</b> of cases. All tokens: ${pct(b.halved_24h)}.`;
    return `Past tokens in this state (${esc(t.odds.scope)}, ${int(o.hours)} hours): halved within 24h <b>${pct(o.halved_24h)}</b> (all tokens ${pct(b.halved_24h)}) · doubled within 72h <b>${pct(o.doubled_72h)}</b> (${pct(b.doubled_72h)}) · dead within 72h <b>${pct(o.dead_72h)}</b> (${pct(b.dead_72h)}).`;
  }

  /* ── status, errors ── */
  function setStatus(kind, text) {
    $("statusDot").className = `dot ${kind}`;
    $("statusText").textContent = text;
  }
  function showError(msg, retry = false) {
    $("errorText").textContent = msg || "";
    $("retryBtn").hidden = !retry;
    $("errorBox").classList.toggle("show", Boolean(msg));
  }
  function formError(msg) {
    $("formError").textContent = msg || "";
    $("formError").hidden = !msg;
  }

  /* ── inputs: forms, presets, view switch ── */
  function fillForms() {
    const chains = Inputs.CHAINS.map((c) => `<option value="${c}">${c}</option>`).join("");
    for (const el of document.querySelectorAll(".chain-select")) el.innerHTML = chains;
    const t = state.inputs.tag || Inputs.DEFAULTS.tag;
    $("tagTokens").value = (t.tokens || []).map((x) => (typeof x === "string" ? x : x.address)).join("\n");
    $("tagChain").value = t.chain;
    $("tagHours").value = t.hours;
    const f = state.inputs.feed || Inputs.DEFAULTS.feed;
    $("feedChain").value = f.chain;
    $("feedMin").value = typeof f.min_mcap === "number" ? usdInput(f.min_mcap) : f.min_mcap;
    $("feedMax").value = typeof f.max_mcap === "number" ? usdInput(f.max_mcap) : f.max_mcap;
    $("feedLiq").value = typeof f.min_liquidity === "number" ? usdInput(f.min_liquidity) : f.min_liquidity;
    $("feedHours").value = f.hours;
  }
  function renderPresetSelect() {
    $("presetSelect").innerHTML = `<option value="">Custom input</option>` +
      state.presets.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join("");
    $("presetSelect").value = state.presetId || "";
  }
  function setView(view) {
    state.view = view;
    for (const b of document.querySelectorAll(".view-switch button")) b.setAttribute("aria-selected", String(b.dataset.view === view));
    $("tagForm").hidden = view !== "tag";
    $("feedForm").hidden = view !== "feed";
    $("heroKicker").textContent = view === "tag" ? "Tag a token" : "Alert feed";
  }
  function readForm(view) {
    if (view === "tag") {
      return { chain: $("tagChain").value, hours: $("tagHours").value.trim(),
        tokens: Inputs.splitTokens($("tagTokens").value).map((a) => ({ address: a, label: state.labels.get(a) ?? null })) };
    }
    return { chain: $("feedChain").value, min_mcap: $("feedMin").value, max_mcap: $("feedMax").value, min_liquidity: $("feedLiq").value, hours: $("feedHours").value.trim() };
  }
  function syncUrl() {
    const i = state.inputs[state.view];
    if (!i || location.protocol === "file:") return;
    history.replaceState(null, "", Inputs.pageQuery(state.view, i, state.presetId) + location.hash);
  }

  /* ── jobs: a build (feed) or a large tag run starts only from a button or the form, by POST ── */
  function showBuild(view, body) {
    if (!body) { $("buildBox").classList.remove("show"); return; }
    const per = body.limits?.heavy_per_hour || 6;
    if (body.build_required && view === "feed") {
      $("buildText").textContent = `No build of this range yet. Building it reads both trending lists (top ${body.limits?.trending_limit || 50} each) and 30 days of candles for every token in range: about 185 Birdeye calls, so builds are limited to ${per} an hour per visitor.`;
      $("buildBtn").textContent = "Build feed";
    } else if (body.build_required) {
      $("buildText").textContent = `${body.uncached} of these tokens are not tagged yet (4 reads each). A page link tags up to ${body.limits?.fresh_per_get || 3} new tokens on its own; more start from this button, ${per} runs an hour per visitor.`;
      $("buildBtn").textContent = `Tag ${body.inputs.tokens.length} tokens`;
    } else {
      $("buildText").textContent = `This is the last build of this range (${dayClock(body.meta.built_at)}). It is not rebuilt on its own.`;
      $("buildBtn").textContent = "Rebuild";
    }
    $("buildBox").classList.add("show");
  }

  /* ── loading (one request at a time; results kept per view) ── */
  async function load({ force = false, build = false } = {}) {
    const view = state.view, inputs = state.inputs[view];
    if (!inputs) return;
    const key = Inputs.apiQuery(view, inputs);
    if (!force && state.keys[view] === key && state.results[view]) { render(state.results[view]); return; }
    if (state.loading) return;
    state.loading = true;
    for (const b of document.querySelectorAll(".input-form button[type=submit], #buildBtn")) b.disabled = true;
    setStatus("loading", view === "feed" ? (build ? "Building the feed" : "Loading the feed") : "Tagging");
    showError("");
    if (build) showBuild(view, null);
    if (!state.results[view] || build) clearBoard(view === "feed" ? (build ? "Reading the trending lists and 30 days of candles per token. A cold build takes about 30 seconds." : "Loading the last build…") : "Reading each token's candles…");
    try {
      const res = await fetch(`api/${view}?${key}`, { method: build ? "POST" : "GET", cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const why = body.failed?.length > 1 ? ` (${body.failed.length} tokens, none could be tagged)` : "";
        throw Object.assign(new Error(body.error ? `${body.error}${why}` : `The server answered HTTP ${res.status}.`), { status: res.status });
      }
      if (body.build_required) {
        state.keys[view] = null;
        state.results[view] = null;
        if (state.view === view) {
          clearBoard(view === "feed" ? "This range has no build yet." : "These tokens are not tagged yet.");
          showBuild(view, body);
          setStatus("warning", "Not built yet");
        }
        return;
      }
      state.keys[view] = key;
      state.results[view] = body;
      if (state.view === view) {
        render(body);
        showBuild(view, body.meta.rebuild ? body : null);
        setStatus(body.meta.stale ? "warning" : "live", body.meta.stale ? "Live, last good build" : view === "feed" ? "Live" : "Tagged");
      }
    } catch (e) {
      if (state.view === view) {
        setStatus("warning", "No data");
        // A bad input is shown under the form; anything else in the banner, with Try again.
        if (e.status === 400) formError(e.message);
        else showError(e.message || "Could not reach the server.", true);
        if (!state.results[view] || state.keys[view] !== key) clearBoard("No data for these inputs.");
      }
    } finally {
      state.loading = false;
      for (const b of document.querySelectorAll(".input-form button[type=submit], #buildBtn")) b.disabled = false;
    }
  }

  function clearBoard(message) {
    state.data = null;
    $("kpis").innerHTML = "";
    $("alertFilters").innerHTML = "";
    $("familyFilters").innerHTML = "";
    $("groupFilters").innerHTML = "";
    $("alertList").innerHTML = `<li class="list-empty">${esc(message)}</li>`;
    $("alertMore").hidden = true;
    $("cards").innerHTML = `<p class="empty">${esc(message)}</p>`;
    $("boardNote").textContent = "";
    $("failedNote").hidden = true;
  }

  /* ── render ── */
  function render(data) {
    state.data = data;
    const now = data.meta.built_at;
    $("lastUpdated").textContent = `Updated ${dayClock(now)} (${tz})`;
    $("chainChip").textContent = `x-chain: ${data.inputs.chain}`;
    $("scopeChip").textContent = data.view === "feed"
      ? `Trending 1h + 24h · ${usdRound(data.inputs.min_mcap)} to ${usdRound(data.inputs.max_mcap)}`
      : `${data.tokens.length} of ${data.inputs.tokens.length} tokens tagged`;
    $("alertsTitle").textContent = "Phase changes";
    $("alertsKicker").textContent = `Last ${data.inputs.hours} hours`;
    $("boardLede").textContent = data.view === "feed"
      ? "Sorted by risk, then by trending rank. Open a card to see its 30-day chart with every phase marked."
      : "One card per token, sorted by risk. Open a card to see its 30-day chart with every phase marked.";
    const failed = data.failed || [];
    $("failedNote").hidden = !failed.length;
    $("failedNote").innerHTML = failed.length ? `<b>Not tagged:</b> ${failed.map((f) => `${esc(state.labels.get(f.address) || shortAddr(f.address))}: ${esc(f.error)}`).join(" · ")}` : "";
    renderKpis();
    renderAlertFilters();
    renderAlerts();
    renderBoardFilters();
    renderCards();
    renderMethod();
    renderSources();
    if (state.openToken) {
      const t = data.tokens.find((x) => x.address === state.openToken);
      if (t && $("detail").open) openDetail(t);
    } else if (!state.hashDone) {
      // #token=<address> opens that token's chart, so a card can be shared as a link
      state.hashDone = true;
      const want = new URLSearchParams(location.hash.slice(1)).get("token");
      const t = want && data.tokens.find((x) => x.address === want);
      if (t) openDetail(t);
    }
  }

  function renderKpis() {
    const { tokens, alerts, meta, phases, view, inputs } = state.data;
    const by = (fn) => tokens.filter(fn);
    const fomo = by((t) => t.phase === "FOMO");
    const falling = by((t) => phases[t.phase].family === "falling");
    const base = by((t) => t.phase === "BASE");
    const day = alerts.filter((a) => a.t >= meta.built_at - 86400);
    const names = (arr) => arr.slice(0, 4).map(sym).join(", ") + (arr.length > 4 ? ` +${arr.length - 4}` : "");
    const kpi = (label, value, small, cls = "") => `<div class="kpi"><span>${label}</span><strong class="${cls}">${value}</strong><small>${esc(small)}</small></div>`;
    $("kpis").innerHTML = [
      kpi("Tokens labelled", tokens.length, view === "feed" ? `of ${meta.trending} on the two trending lists` : `of ${inputs.tokens.length} entered`),
      kpi("FOMO now", fomo.length, fomo.length ? names(fomo) : "none right now", fomo.length ? "accent" : ""),
      kpi("Falling phases", falling.length, falling.length ? names(falling) : "dumping, floor, rug, post-rug"),
      kpi("Basing after a dump", base.length, base.length ? names(base) : "none right now"),
      kpi("Phase changes, 24h", day.length, `${day.filter((a) => a.priority === "high").length} rated high risk`),
    ].join("");
  }

  function renderAlertFilters() {
    const { alerts } = state.data;
    const count = (p) => alerts.filter((a) => p === "all" || a.priority === p).length;
    $("alertFilters").innerHTML = ["all", "high", "watch", "info"].map((p) =>
      `<button class="filter-btn" type="button" data-risk="${p}" aria-pressed="${state.alertRisk === p}">${p === "all" ? "All" : RISK_NAME[p]} <b>${count(p)}</b></button>`).join("");
  }

  function renderAlerts() {
    const { alerts, meta, tokens, inputs } = state.data;
    const list = alerts.filter((a) => state.alertRisk === "all" || a.priority === state.alertRisk);
    const shown = list.slice(0, state.alertLimit);
    $("alertList").innerHTML = shown.length ? shown.map((a) => {
      const onBoard = tokens.some((t) => t.address === a.address);
      return `<li class="alert">
        <div class="alert-time"><b>${clock(a.t)}</b><small>${ago(a.t, meta.built_at)}</small></div>
        <button class="alert-token" type="button" data-open="${esc(a.address)}" ${onBoard ? "" : "disabled"} aria-label="Open the chart for ${esc(sym(a))}">${logo(a)}<span><b>${esc(sym(a))}</b><small>${usd(a.mc)}</small></span></button>
        <div class="alert-body">
          <div class="alert-move">${phasePill(a.from)}<span class="arrow" aria-label="to">→</span>${phasePill(a.to, a.wave)}${flagTags(a.flags)}</div>
          <p>${esc(a.reason)}</p>
          <small>${oddsLine(a, true)}</small>
        </div>
        ${riskPill(a.priority)}
      </li>`;
    }).join("") : `<li class="list-empty">No phase changes ${state.alertRisk === "all" ? "" : `rated ${RISK_NAME[state.alertRisk].toLowerCase()} `}in the last ${inputs.hours} hours.</li>`;
    const more = $("alertMore");
    more.hidden = list.length <= state.alertLimit;
    more.textContent = `Show ${Math.min(12, list.length - state.alertLimit)} more`;
  }

  // The market-cap groups only make sense when the feed's range spans the split.
  const showGroups = () => state.data.view === "feed" && state.data.inputs.min_mcap < state.data.limits.group_split && state.data.inputs.max_mcap > state.data.limits.group_split;
  function filteredTokens() {
    const grp = showGroups() ? state.group : "all";
    return state.data.tokens.filter((t) => (state.family === "all" || state.data.phases[t.phase].family === state.family) && (grp === "all" || t.group === grp));
  }

  function renderBoardFilters() {
    const { tokens, phases } = state.data;
    const grp = showGroups() ? state.group : "all";
    const famCount = (f) => tokens.filter((t) => (f === "all" || phases[t.phase].family === f) && (grp === "all" || t.group === grp)).length;
    $("familyFilters").innerHTML = ["all", "rising", "pause", "falling", "dead"].map((f) =>
      `<button class="filter-btn" type="button" data-family="${f}" aria-pressed="${state.family === f}">${f === "all" ? "All phases" : `<i class="key ${f}" aria-hidden="true"></i>${FAMILY_NAME[f]}`} <b>${famCount(f)}</b></button>`).join("");
    if (!showGroups()) { $("groupFilters").innerHTML = ""; return; }
    const split = usdRound(state.data.limits.group_split);
    const grpCount = (g) => tokens.filter((t) => g === "all" || t.group === g).length;
    $("groupFilters").innerHTML = [["all", "Any market cap"], ["small", `Under ${split}`], ["mid", `${split} and up`]].map(([g, label]) =>
      `<button class="filter-btn" type="button" data-group="${g}" aria-pressed="${state.group === g}">${label} <b>${grpCount(g)}</b></button>`).join("");
  }

  function renderCards() {
    const list = filteredTokens();
    const { meta, inputs, view } = state.data;
    const now = meta.built_at;
    $("cards").innerHTML = list.length ? list.map((t) => {
      const ranks = Object.entries(t.ranks || {}).map(([k, v]) => `<span class="rank" title="Rank on the ${k} trending list">${k} #${v}</span>`).join("");
      const lpText = !t.lp ? "N/A" : t.lp.status === "normal" ? `Normal (${t.lp.ratio.toFixed(2)})` : t.lp.status === "pulled" ? `Pulled (${t.lp.ratio.toFixed(2)})` : `Added (${t.lp.ratio.toFixed(2)})`;
      const sub = t.name || (t.symbol || state.labels.get(t.address) ? shortAddr(t.address) : "");
      return `<article class="card" aria-label="${esc(sym(t))}">
        <div class="card-head">
          <div class="coin">${logo(t, 32)}<div><b>${esc(sym(t))}</b><small>${esc(sub)}</small></div></div>
          <div class="card-tags">${ranks}${riskPill(t.priority)}</div>
        </div>
        <div class="card-phase">${phasePill(t.phase, t.wave)}<span class="muted chip-sm">for ${ago(t.since, now).replace(" ago", "")}</span>${flagTags(t.flags, t.lp)}</div>
        <p class="card-reason">${esc(t.reason)}</p>
        ${spark(t)}
        <div class="metrics">
          <div><span>Market cap</span><b>${usd(t.mc)}</b></div>
          <div><span>From wave peak</span><b>${t.fromPeak > 0.005 ? `−${pct(t.fromPeak)}` : "at peak"}</b></div>
          <div><span>24h change</span><b>${signed(t.change24h)}</b></div>
          <div><span>24h vol / MC</span><b>${t.turnover != null ? `${t.turnover.toFixed(2)}x` : "N/A"}</b></div>
          <div><span>Liquidity</span><b>${usd(t.liquidity)}</b></div>
          <div><span title="Liquidity change over the last hour divided by the square root of the price change. Near 1.00 means no LP was added or removed.">LP, last hour</span><b>${lpText}</b></div>
        </div>
        <p class="odds">${oddsLine(t)}</p>
        <div class="card-foot">
          <button class="btn btn-secondary btn-sm" type="button" data-open="${esc(t.address)}">30-day chart</button>
          <a class="link-pill" href="${TERMINAL(inputs.chain, t.address)}" target="_blank" rel="noreferrer">Birdeye Terminal ↗</a>
        </div>
      </article>`;
    }).join("") : `<p class="empty">${state.data.tokens.length ? "No token is in this phase right now." : view === "feed" ? "No trending token matches this range right now. Widen the market-cap range or lower the liquidity floor." : "No token could be tagged."}</p>`;
    const old = list.filter((t) => !t.tested).length;
    $("boardNote").innerHTML = `${list.length} of ${state.data.tokens.length} tokens shown. ${old ? `${old} ${old === 1 ? "is" : "are"} older than 90 days: the label uses the last 30 days and has no backtest odds. ` : ""}Risk comes from how often past tokens in the same state halved within 24 hours: high at 20% or more, elevated at 12% or more. A rug or a pulled LP is always high.`;
  }

  /* ── charts ── */
  function hourSeries(t, hours) {
    const s = t.series;
    const n = s.mc.length;
    const from = hours ? Math.max(0, n - hours) : 0;
    const out = [];
    for (let i = from; i < n; i++) out.push({ t: s.t0 + i * 3600, mc: s.mc[i], code: state.data.codes[s.ph[i]], wave: s.wave[i] });
    return out;
  }
  function runs(pts) {
    const out = [];
    for (const p of pts) {
      const last = out[out.length - 1];
      if (last && last.code === p.code && last.wave === p.wave) { last.end = p.t; last.mcEnd = p.mc; last.n++; }
      else out.push({ code: p.code, wave: p.wave, start: p.t, end: p.t, mcStart: p.mc, mcEnd: p.mc, n: 1 });
    }
    return out;
  }
  function logScale(pts, top, bottom) {
    const vals = pts.map((p) => p.mc).filter((v) => v > 0);
    let lo = Math.log10(Math.min(...vals)), hi = Math.log10(Math.max(...vals));
    if (hi - lo < 0.05) { lo -= 0.05; hi += 0.05; }
    return { y: (v) => bottom - ((Math.log10(Math.max(v, 1e-9)) - lo) / (hi - lo)) * (bottom - top), lo, hi };
  }
  function bands(pts, x, y0, h, step) {
    // one rect per phase run with a 1px surface gap; FOMO and rugs get a hatch on top
    return runs(pts).map((r) => {
      const x0 = x(r.start), x1 = x(r.end) + step;
      const w = Math.max(1, x1 - x0 - 1);
      const f = fam(r.code);
      return `<rect class="band ${f}" x="${x0.toFixed(1)}" y="${y0}" width="${w.toFixed(1)}" height="${h}" rx="1"/>` +
        (HATCH.has(r.code) ? `<rect x="${x0.toFixed(1)}" y="${y0}" width="${w.toFixed(1)}" height="${h}" fill="url(#hatch)"/>` : "");
    }).join("");
  }
  const HATCH_DEF = `<defs><pattern id="hatch" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2" height="4" fill="rgba(9,11,12,.7)"/></pattern></defs>`;

  function spark(t) {
    const pts = hourSeries(t, 168);
    if (pts.length < 2) return "";
    const W = 320, H = 64, stripH = 8, plotB = H - stripH - 6;
    const step = W / pts.length;
    const x = (ts) => ((ts - pts[0].t) / 3600) * step;
    const { y } = logScale(pts, 4, plotB);
    const d = pts.map((p, i) => `${i ? "L" : "M"}${(x(p.t) + step / 2).toFixed(1)},${y(p.mc).toFixed(1)}`).join("");
    const days = Math.round(pts.length / 24);
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Market cap and phase over the last ${days} days">${HATCH_DEF}
      <path class="line" d="${d}" vector-effect="non-scaling-stroke"/>${bands(pts, x, H - stripH, stripH, step)}</svg>`;
  }

  function legendHtml(codes) {
    return [...new Set(codes)].map((c) => `<span><i class="key ${fam(c)}${HATCH.has(c) ? " hatch" : ""}" aria-hidden="true"></i>${esc(state.data.phases[c].name)}</span>`).join("");
  }

  function openDetail(t) {
    state.openToken = t.address;
    if (location.protocol !== "file:") history.replaceState(null, "", `${location.search}#token=${t.address}`);
    const dlg = $("detail");
    $("detailCoin").innerHTML = `${logo(t, 32)}<div><b>${esc(sym(t))}</b><small>${esc(t.name || shortAddr(t.address))} · ${usd(t.mc)}</small></div>${phasePill(t.phase, t.wave)}${riskPill(t.priority)}<a class="link-pill" href="${TERMINAL(state.data.inputs.chain, t.address)}" target="_blank" rel="noreferrer">Birdeye Terminal ↗</a>`;
    $("detailReason").innerHTML = `${esc(t.reason)} <span class="muted">${oddsLine(t)}</span>`;
    const pts = hourSeries(t, 0);
    $("detailLegend").innerHTML = legendHtml(pts.map((p) => p.code));
    const rs = runs(pts);
    $("runTable").querySelector("tbody").innerHTML = rs.slice().reverse().map((r) =>
      `<tr><td class="mono">${dayClock(r.start)}</td><td>${phasePill(r.code)}</td><td>${r.code === "DEAD" ? "–" : r.wave}</td><td class="right">${r.n}</td><td class="right mono">${usd(r.mcStart)} → ${usd(r.mcEnd)}</td></tr>`).join("");
    if (!dlg.open) dlg.showModal();
    drawDetail(t, pts);
  }

  function drawDetail(t, pts) {
    const box = $("detailChart");
    const W = Math.max(320, box.clientWidth || 900), H = 300;
    const L = 56, R = 12, top = 10, stripH = 14, plotB = H - 26 - stripH - 8;
    const step = (W - L - R) / pts.length;
    const x = (ts) => L + ((ts - pts[0].t) / 3600) * step;
    const sc = logScale(pts, top, plotB);
    const d = pts.map((p, i) => `${i ? "L" : "M"}${(x(p.t) + step / 2).toFixed(1)},${sc.y(p.mc).toFixed(1)}`).join("");
    // y ticks at 1-2-5 steps inside the log range
    const ticks = [];
    for (let e = Math.floor(sc.lo); e <= Math.ceil(sc.hi); e++) for (const m of [1, 2, 5]) {
      const v = m * 10 ** e;
      if (Math.log10(v) >= sc.lo && Math.log10(v) <= sc.hi) ticks.push(v);
    }
    const yTicks = (ticks.length > 8 ? ticks.filter((v) => /^1/.test(String(v / 10 ** Math.floor(Math.log10(v))))) : ticks)
      .map((v) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${sc.y(v).toFixed(1)}" y2="${sc.y(v).toFixed(1)}"/><text class="tick" x="${L - 8}" y="${(sc.y(v) + 3).toFixed(1)}" text-anchor="end">${usd(v)}</text>`).join("");
    const days = [];
    const first = Math.ceil(pts[0].t / 86400) * 86400;
    const every = pts.length > 24 * 20 ? 4 : pts.length > 24 * 8 ? 2 : 1;
    for (let ts = first, k = 0; ts <= pts[pts.length - 1].t; ts += 86400, k++) if (k % every === 0) days.push(ts);
    const xTicks = days.map((ts) => `<text class="tick" x="${x(ts).toFixed(1)}" y="${H - 6}" text-anchor="middle">${new Date(ts * 1000).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}</text>`).join("");
    box.setAttribute("aria-label", `${sym(t)} market cap over ${Math.round(pts.length / 24)} days on a log scale, with the phase of every hour in the strip below`);
    box.innerHTML = `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" tabindex="0" aria-hidden="false">${HATCH_DEF}
      ${yTicks}<path class="line" d="${d}"/>
      ${bands(pts, x, plotB + 8, stripH, step)}${xTicks}
      <line class="crosshair" id="cross" y1="${top}" y2="${plotB + 8 + stripH}" visibility="hidden"/>
      <circle class="dot-now" id="crossDot" r="4" visibility="hidden"/>
      <rect class="hit" x="${L}" y="0" width="${W - L - R}" height="${H}" id="hit"/></svg>`;
    const svg = box.querySelector("svg"), tip = $("detailTip");
    let idx = pts.length - 1;
    const show = (i) => {
      idx = Math.max(0, Math.min(pts.length - 1, i));
      const p = pts[idx], cx = x(p.t) + step / 2;
      const cross = svg.querySelector("#cross"), dot = svg.querySelector("#crossDot");
      cross.setAttribute("x1", cx); cross.setAttribute("x2", cx); cross.setAttribute("visibility", "visible");
      dot.setAttribute("cx", cx); dot.setAttribute("cy", sc.y(p.mc)); dot.setAttribute("visibility", "visible");
      tip.innerHTML = `<div class="tip-head">${dayClock(p.t)} (${esc(tz)})</div><div class="tip-row">${phasePill(p.code, p.wave)}</div><div class="tip-row">Market cap <b>${usd(p.mc)}</b></div>`;
      const rect = svg.getBoundingClientRect(), host = box.parentElement.getBoundingClientRect();
      const px = (cx / W) * rect.width + rect.left - host.left;
      tip.style.left = `${Math.min(Math.max(8, px + 12), host.width - 240)}px`;
      tip.style.top = `${rect.top - host.top + 8}px`;
      tip.classList.add("show");
    };
    const hide = () => { tip.classList.remove("show"); svg.querySelector("#cross").setAttribute("visibility", "hidden"); svg.querySelector("#crossDot").setAttribute("visibility", "hidden"); };
    svg.addEventListener("pointermove", (e) => {
      const r = svg.getBoundingClientRect();
      show(Math.floor((((e.clientX - r.left) / r.width) * W - L) / step));
    });
    svg.addEventListener("pointerleave", hide);
    svg.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); show(idx + (e.key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 24 : 1)); }
      if (e.key === "Escape") hide();
    });
    svg.addEventListener("focus", () => show(idx));
    svg.addEventListener("blur", hide);
  }

  /* ── method + sources ── */
  const RULES = {
    DEAD: "24h volume under $10K.",
    RUG_NOW: "Price fell 60% or more within one hour (15-minute closes), from a market cap of $300K+ and from at least half the wave peak. Kept for 6 hours.",
    FOMO: "Up 20% in 1 hour on 3x the usual hourly volume, or up 50% in 4 hours on 2x, while at the 6-hour high.",
    POST_RUG_ACCUM: "After a rug, still under half the pre-rug price, but no new low for 24 hours and a 24-hour range of 60% or less.",
    POST_RUG_DRIFT: "After a rug, still under half the pre-rug price, any other case.",
    RUNNING: "In a rising wave and less than 20% under the wave high.",
    COOLING: "In a rising wave, 20% to 50% under the wave high, set 3+ hours ago.",
    CONSOLIDATING: "Like cooling off, but the high is 24+ hours old and the 24-hour range is 35% or less.",
    DUMPING: "The wave ended (50% off its peak) and a new low printed in the last 6 hours.",
    BOTTOMING: "The wave ended, no new low for 6 to 24 hours, or the 24-hour range is still above 60%.",
    BASE: "The wave ended, no new low for 24+ hours, and the 24-hour range is 60% or less.",
  };
  const RULE_ORDER = ["DEAD", "RUG_NOW", "FOMO", "POST_RUG_ACCUM", "POST_RUG_DRIFT", "RUNNING", "COOLING", "CONSOLIDATING", "DUMPING", "BOTTOMING", "BASE"];
  function renderMethod() {
    const { stats } = state.data;
    const cell = (o, k) => (o ? pct(o[k]) : "N/A");
    const base = stats.baseline.all;
    $("ruleTable").querySelector("tbody").innerHTML = RULE_ORDER.map((c) => {
      const o = stats.phase[c]?.all;
      return `<tr><td>${phasePill(c)}</td><td class="rule">${RULES[c]}</td><td class="right">${o ? int(o.hours) : "N/A"}</td><td class="right">${cell(o, "halved_24h")}</td><td class="right">${cell(o, "dead_72h")}</td><td class="right">${cell(o, "doubled_72h")}</td></tr>`;
    }).join("") + `<tr><td><b>All live hours</b></td><td class="rule">Every hour that was not dead, for comparison.</td><td class="right">${int(base.hours)}</td><td class="right">${pct(base.halved_24h)}</td><td class="right">${pct(base.dead_72h)}</td><td class="right">${pct(base.doubled_72h)}</td></tr>`;
    $("ruleNote").innerHTML = `<b>Backtest:</b> ${int(stats.sample.tokens)} pump.fun tokens on Solana and ${int(stats.sample.token_hours)} token-hours, each hour labelled with only the data before it. "Halved" means some close in the next 24 hours sat 50% or more below the price at that hour. "Dead" means under $10K of 24h volume 72 hours later. Waves start at +100% from a confirmed low and end at −50% from the peak.`;
    const F = [
      ["churn", "Churn", "24h volume at or above market cap"],
      ["blowoff", "Blow-off", "Up 200% or more in 24 hours"],
      ["deep", "−95% from ATH", "95% or more under the all-time high (dead after 72h: " + pct(stats.flag.deep.with.dead_72h) + " with, " + pct(stats.flag.deep.without.dead_72h) + " without)"],
      ["rug_severe", "Rug ≥ 90%", "The rug fell 90% or more within one hour"],
      ["crash", "Crash 60–90%", "The rug fell 60% to 90% within one hour"],
    ];
    $("flagTable").querySelector("tbody").innerHTML = F.map(([k, name, rule]) => {
      const f = stats.flag[k];
      return `<tr><td><span class="tag">${name}</span></td><td class="rule">${rule}</td><td class="right">${f?.with ? pct(f.with.halved_24h) : "N/A"}</td><td class="right">${f?.without ? pct(f.without.halved_24h) : "N/A"}</td></tr>`;
    }).join("") + `<tr><td><span class="tag separate">LP pulled</span></td><td class="rule">Over the last hour, liquidity fell more than 20% beyond what the price move explains (pool liquidity follows the square root of price). Not backtested.</td><td class="right">N/A</td><td class="right">N/A</td></tr>`;
  }

  function renderSources() {
    const { tokens, skipped, meta, stats, view, inputs, limits } = state.data;
    $("endpointLines").innerHTML = ENDPOINTS[view].map(([label, path]) => `<div class="code-line"><span>${label}</span><code>${path}</code></div>`).join("");
    if (view === "feed") {
      $("sourcesLede").textContent = `The feed reads both Birdeye trending lists on ${inputs.chain}, then 30 days of 15-minute candles and the last hour of liquidity for each token in range. The server keeps each build ${Math.round(meta.refresh_seconds / 60)} minutes; the default range is rebuilt on its own, any other range from the Build button. Visitors never need a key.`;
      $("scopeText").textContent = `${tokens.length} tokens from the top ${limits.trending_limit} of the 1h and 24h trending lists (${meta.trending} distinct), between ${usdRound(inputs.min_mcap)} and ${usdRound(inputs.max_mcap)} market cap with ${usdRound(inputs.min_liquidity)}+ liquidity`;
      const why = {};
      for (const s of skipped) why[s.why] = (why[s.why] || 0) + 1;
      $("skippedText").textContent = Object.keys(why).length ? Object.entries(why).map(([k, v]) => `${v} ${k}`).join(" · ") : "none";
      $("mcapText").textContent = "15-minute close × supply from the trending list (market cap ÷ price)";
      $("snapshotTime").textContent = `${dayClock(meta.built_at)} (${tz})${meta.stale ? " · last good build" : ""} · ${meta.birdeye_calls} Birdeye calls in ${(meta.build_ms / 1000).toFixed(1)}s`;
    } else {
      $("sourcesLede").textContent = `Each token costs four reads on ${inputs.chain}, plus one for its name the first time: market data for supply, creation info for its age, 30 days of 15-minute candles, and the last hour of liquidity. The server keeps each tag for ${Math.round(meta.refresh_seconds / 60)} minutes.`;
      $("scopeText").textContent = `${tokens.length} of the ${inputs.tokens.length} tokens entered`;
      $("skippedText").textContent = (state.data.failed || []).length ? state.data.failed.map((f) => `${state.labels.get(f.address) || shortAddr(f.address)}: ${f.error}`).join(" · ") : "none";
      $("mcapText").textContent = "15-minute close × supply from Birdeye market data (market cap ÷ price)";
      $("snapshotTime").textContent = `${dayClock(meta.built_at)} (${tz}) · ${(meta.build_ms / 1000).toFixed(1)}s`;
    }
    $("backtestText").textContent = `${int(stats.sample.tokens)} pump.fun tokens, ${int(stats.sample.token_hours)} token-hours (built ${stats.sample.built.replace("T", " ")} UTC)`;
  }

  /* ── events ── */
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.view) { switchView(b.dataset.view); return; }
    if (b.id === "retryBtn") { load({ force: true }); return; }
    if (b.id === "buildBtn") { load({ force: true, build: true }); return; }
    if (!state.data) return;
    if (b.dataset.risk) { state.alertRisk = b.dataset.risk; state.alertLimit = 12; renderAlertFilters(); renderAlerts(); }
    else if (b.dataset.family) { state.family = b.dataset.family; renderBoardFilters(); renderCards(); }
    else if (b.dataset.group) { state.group = b.dataset.group; renderBoardFilters(); renderCards(); }
    else if (b.dataset.open) { const t = state.data.tokens.find((x) => x.address === b.dataset.open); if (t) openDetail(t); }
    else if (b.id === "alertMore") { state.alertLimit += 12; renderAlerts(); }
    else if (b.id === "detailClose") closeDetail();
  });

  function resetFilters() { state.alertRisk = "all"; state.alertLimit = 12; state.family = "all"; state.group = "all"; }

  function switchView(view) {
    if (view === state.view) return;
    setView(view);
    resetFilters();
    formError("");
    showError("");
    showBuild(view, null);
    if (!state.inputs[view]) {
      const p = state.presets.find((x) => x.view === view);
      state.inputs[view] = p ? Inputs.validate(view, p.inputs) : null;
      state.presetId = p?.id ?? null;
      fillForms();
    } else {
      const p = state.presets.find((x) => x.view === view && Inputs.apiQuery(view, Inputs.validate(view, x.inputs)) === Inputs.apiQuery(view, state.inputs[view]));
      state.presetId = p?.id ?? null;
    }
    $("presetSelect").value = state.presetId || "";
    syncUrl();
    if (state.inputs[view]) load(); else clearBoard("Enter at least one token address.");
  }

  for (const form of [$("tagForm"), $("feedForm")]) {
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const view = form.id === "tagForm" ? "tag" : "feed";
      let inputs;
      try { inputs = Inputs.validate(view, readForm(view)); } catch (problem) { formError(problem.message); return; }
      formError("");
      resetFilters();
      state.inputs[view] = inputs;
      const p = state.presets.find((x) => x.view === view && Inputs.apiQuery(view, Inputs.validate(view, x.inputs)) === Inputs.apiQuery(view, inputs));
      state.presetId = p?.id ?? null;
      $("presetSelect").value = state.presetId || "";
      syncUrl();
      load({ force: true, build: true }); // an explicit submit may start a build (POST)
    });
  }

  $("presetSelect").addEventListener("change", (e) => {
    const p = state.presets.find((x) => x.id === e.target.value);
    if (!p) { state.presetId = null; syncUrl(); return; }
    state.presetId = p.id;
    state.inputs[p.view] = Inputs.validate(p.view, p.inputs);
    resetFilters();
    formError("");
    showBuild(p.view, null);
    setView(p.view);
    fillForms();
    syncUrl();
    load();
  });

  // Clean up directly instead of only on the dialog's 'close' event, which background tabs can hold back.
  function detailClosed() {
    state.openToken = null;
    $("detailTip").classList.remove("show");
    if (location.hash.startsWith("#token=")) history.replaceState(null, "", location.pathname + location.search);
  }
  function closeDetail() {
    if ($("detail").open) $("detail").close();
    detailClosed();
  }
  $("detail").addEventListener("close", detailClosed); // Esc key
  $("detail").addEventListener("click", (e) => { if (e.target === $("detail")) closeDetail(); });
  let resizeTimer;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const t = state.openToken && state.data?.tokens.find((x) => x.address === state.openToken);
      if (t) drawDetail(t, hourSeries(t, 0));
    }, 150);
  });

  /* ── start ── */
  (async () => {
    let start;
    try {
      start = await Inputs.resolve();
    } catch {
      setStatus("warning", "No data");
      showError("Could not load the presets. Serve this folder with npm run dev.", false);
      return;
    }
    state.presets = start.presets;
    state.labels = start.labels;
    state.presetId = start.presetId ?? null;
    setView(start.view);
    state.inputs[start.view] = start.inputs;
    fillForms(); // with an error, this keeps what was typed so it can be fixed
    if (start.error) {
      state.inputs[start.view] = null;
      renderPresetSelect();
      setStatus("warning", "Check the input");
      formError(start.error);
      clearBoard("Fix the input above, or pick a preset.");
      return;
    }
    renderPresetSelect();
    await load();
  })();
  // The feed re-reads every 5 minutes while the page is visible (a GET: it serves builds, it never starts
  // one for a custom range); a hidden tab makes no calls and catches up when shown again.
  let lastPoll = Date.now();
  const poll = () => { lastPoll = Date.now(); if (state.view === "feed" && state.inputs.feed) load({ force: true }); };
  setInterval(() => { if (!document.hidden) poll(); }, POLL_MS);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - lastPoll >= POLL_MS) poll(); });
})();
