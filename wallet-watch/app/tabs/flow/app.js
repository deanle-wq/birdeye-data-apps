(() => {
  "use strict";

  const state = { config: null, presets: [], data: null, error: null, needsRun: null, loading: false, cache: new Map(), shownKey: null };
  const $ = (id) => document.getElementById(id);
  const el = {
    pageState: $("pageState"), pageEyebrow: $("pageEyebrow"), pageTitle: $("pageTitle"), pageLede: $("pageLede"),
    lockWallet: $("lockWallet"), lockLabel: $("lockLabel"), lockWindow: $("lockWindow"), lockCoverage: $("lockCoverage"),
    form: $("flowForm"), walletInput: $("walletInput"), directionSelect: $("directionSelect"), tokenInput: $("tokenInput"),
    hoursInput: $("hoursInput"), destinationInput: $("destinationInput"), gapInput: $("gapInput"), excludeInput: $("excludeInput"),
    presetSelect: $("presetSelect"), titleInput: $("titleInput"), loadButton: $("loadButton"), refreshButton: $("refreshButton"),
    formError: $("formError"), formNote: $("formNote"), coverageNote: $("coverageNote"), metricGrid: $("metricGrid"),
    clockPanel: $("clockPanel"), clockTitle: $("clockTitle"), clockLine: $("clockLine"), clockStatus: $("clockStatus"), clockGrid: $("clockGrid"), batchBody: document.querySelector("#batchTable tbody"),
    chart: $("chart"), chartTitle: $("chartTitle"), chartLine: $("chartLine"), chartLegend: $("chartLegend"),
    tokenBody: document.querySelector("#tokenTable tbody"), tokensEmpty: $("tokensEmpty"),
    largestBody: document.querySelector("#largestTable tbody"), partiesBody: document.querySelector("#partiesTable tbody"), partiesLine: $("partiesLine"),
    toast: $("toast"),
  };

  const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const usdCompact = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
  const num = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
  const amountFmt = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
  const esc = (v) => String(v ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
  const money = (v, compact = true) => (typeof v === "number" && Number.isFinite(v) ? (compact && Math.abs(v) >= 10_000 ? usdCompact : usd).format(v) : "N/A");
  const short = Inputs.shortAddress;
  const utc = (t, withYear = false) => (t ? new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}), hour: "2-digit", minute: "2-digit" }).format(new Date(t * 1000)) + " UTC" : "N/A");
  function duration(seconds) {
    if (seconds === null || seconds === undefined) return "N/A";
    const d = Math.floor(seconds / 86400), h = Math.floor((seconds % 86400) / 3600), m = Math.floor((seconds % 3600) / 60);
    return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
  }
  const walletLink = (a) => `<a class="mono-link" href="https://birdeyeterminal.com/solana/wallet-analyzer/${esc(a)}" target="_blank" rel="noreferrer" title="${esc(a)}">${esc(short(a))}</a>`;
  const party = (a, label) => `${label ? `<b class="party-label">${esc(label)}</b> ` : ""}${walletLink(a)}`;
  const tokenName = (r) => esc(r.symbol || short(r.mint));

  function toast(message) {
    el.toast.textContent = message;
    el.toast.classList.add("show");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.toast.classList.remove("show"), 2600);
  }

  /* ── form ── */
  function renderForm(c, raw = {}) {
    el.presetSelect.innerHTML = [`<option value="">Custom wallet</option>`, ...state.presets.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`)].join("");
    el.presetSelect.value = c?.presetId || "";
    el.directionSelect.innerHTML = Inputs.DIRECTIONS.map((d) => `<option value="${d}">${esc(Inputs.DIRECTION_NAMES[d])}</option>`).join("");
    el.directionSelect.value = c?.direction || "out";
    el.walletInput.value = c?.wallet ?? raw.wallet ?? "";
    el.tokenInput.value = c?.token ?? raw.token ?? "";
    el.hoursInput.value = c?.hours ?? raw.hours ?? 24;
    el.destinationInput.value = c?.destination ?? raw.destination ?? "";
    el.gapInput.value = c?.gap ?? raw.gap ?? 24;
    el.excludeInput.value = c?.exclude ?? raw.exclude ?? "";
    el.titleInput.value = c?.customTitle ? c.title : "";
  }
  function readForm() {
    return {
      wallet: el.walletInput.value, direction: el.directionSelect.value, token: el.tokenInput.value, hours: el.hoursInput.value,
      destination: el.destinationInput.value, gap: el.gapInput.value, exclude: el.excludeInput.value, title: el.titleInput.value,
    };
  }
  function showFormError(message) {
    el.formError.hidden = !message;
    el.formError.textContent = message || "";
  }
  // The page says it reads one wallet; when a list was pasted (here or in the app's shared box), which one.
  function showFormNote() {
    el.formNote.textContent = state.config?.note || "One wallet at a time. Load flow reads up to 80 pages of transfers and labels the 200 largest counterparties: a large job, so a link or a preset shows a saved answer and a new read is limited per visitor each hour.";
  }

  /* ── load ── */
  // A preset or a link asks the server for a saved answer (GET). Only the Load flow and Refresh buttons
  // start a new read (POST): a read is a large job, limited per visitor each hour.
  async function load({ run = false } = {}) {
    const c = state.config;
    if (!c) return;
    const params = Inputs.apiQuery(c);
    const key = params.toString();
    if (!run && state.cache.has(key)) {
      state.data = state.cache.get(key);
      state.shownKey = key;
      state.error = null;
      state.needsRun = null;
      render();
      return;
    }
    state.loading = true;
    state.error = null;
    state.needsRun = null;
    render();
    try {
      const response = run
        ? await fetch("api/flow", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(Object.fromEntries(params)) })
        : await fetch(`api/flow?${c.presetId ? new URLSearchParams({ preset: c.presetId }) : params}`);
      const body = await response.json().catch(() => ({}));
      if (response.status === 409 && body.needs_run) {
        state.data = null;
        state.needsRun = body.error;
        return;
      }
      if (!response.ok) throw new Error(body.error || `The server answered HTTP ${response.status}.`);
      state.cache.set(key, body);
      state.data = body;
      state.shownKey = key;
    } catch (error) {
      state.data = null;
      state.error = error.message === "Failed to fetch" ? "Could not reach this app's server." : error.message;
    } finally {
      state.loading = false;
      render();
    }
  }

  /* ── render ── */
  function renderIdentity() {
    const c = state.config, d = state.data;
    el.pageEyebrow.textContent = c?.eyebrow || "Wallet flow";
    el.pageTitle.textContent = c?.title || "Wallet flow";
    el.pageLede.textContent = c?.lede || "Transfers in and out of one Solana wallet, by hour and token, from Birdeye Data.";
    document.title = `${c?.title || "Wallet flow"} · Birdeye Data`;
    el.lockWallet.innerHTML = c ? walletLink(c.wallet) : "–";
    el.lockLabel.textContent = d ? (d.identity?.label || "Not labelled") : "–";
    el.lockWindow.textContent = c ? `${Inputs.DIRECTION_NAMES[c.direction]} · ${c.hours < 48 ? `${c.hours} h` : `${num.format(c.hours / 24)} days`}${c.token ? ` · ${c.token === "SOL" ? "SOL" : short(c.token)}` : ""}` : "–";
    el.lockCoverage.textContent = d ? (d.window.complete ? "Whole window" : `From ${utc(d.window.covered_from)}`) : "–";
  }

  function renderState() {
    const pill = el.pageState;
    pill.classList.remove("ready", "error");
    if (state.loading) pill.textContent = "Loading";
    else if (state.error) { pill.textContent = "Failed"; pill.classList.add("error"); }
    else if (state.data) { pill.textContent = `${state.data.saved ? "Saved" : "Live"} · ${state.data.meta.calls} reads`; pill.classList.add("ready"); }
    else if (state.needsRun) pill.textContent = "Press Load flow";
    else pill.textContent = "No wallet";
    el.loadButton.disabled = state.loading;
    el.refreshButton.disabled = state.loading || !state.config;
    el.loadButton.textContent = state.loading ? "Loading…" : "Load flow";
  }

  function renderCoverage() {
    const d = state.data;
    const notes = [];
    if (d && !d.window.complete) {
      notes.push(`Counted from ${utc(d.window.covered_from)} to now (${num.format(d.totals.counted_hours)} of ${num.format(d.inputs.hours)} hours): ${d.meta.budget_spent ? `the ${d.meta.call_budget}-read budget ran out on this busy wallet` : `Birdeye stopped answering (${d.meta.partial_reason})`}. Shorten the window for a complete count.`);
    }
    if (d?.meta.overflow_seconds) notes.push(`${d.meta.overflow_seconds} second(s) held more than 100 transfers; only the first 100 of each are counted.`);
    if (d && !d.meta.labels_ok) notes.push("Birdeye Wallet Identity did not answer, so counterparties have no labels and a destination given as a label name cannot match.");
    if ((d?.totals.out.unpriced || 0) + (d?.totals.in.unpriced || 0)) notes.push(`${(d.totals.out.unpriced || 0) + (d.totals.in.unpriced || 0)} transfer(s) had no USD value from Birdeye and count as $0.`);
    el.coverageNote.hidden = !notes.length;
    el.coverageNote.textContent = notes.join(" ");
  }

  function metric(label, value, note) {
    return `<article class="metric"><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(note)}</small></article>`;
  }
  function renderMetrics() {
    const d = state.data;
    if (state.loading) { el.metricGrid.innerHTML = `<div class="metric-skeleton"></div>`.repeat(4); return; }
    if (!d) {
      const head = state.error ? "Could not load this wallet." : state.needsRun ? "Not read yet." : "No wallet yet.";
      el.metricGrid.innerHTML = `<div class="empty-state wide"><strong>${esc(head)}</strong><span>${esc(state.error || state.needsRun || "Enter a Solana wallet above.")}</span></div>`;
      return;
    }
    const t = d.totals, dir = d.inputs.direction;
    const daily = d.inputs.hours > 72;
    const rate = (n, isUsd) => `${isUsd ? money(daily ? n * 24 : n) : num.format(daily ? n * 24 : n)} a${daily ? " day" : "n hour"}`;
    const tokens = (n) => `${n} token${n === 1 ? "" : "s"}`;
    const cards = [];
    if (dir !== "in") cards.push(metric("Transfers out", num.format(t.out.transfers), `${rate(t.per_hour.out)} · ${tokens(t.out.tokens)}`), metric("USD out", money(t.out.usd), rate(t.per_hour.out_usd, true)));
    if (dir !== "out") cards.push(metric("Transfers in", num.format(t.in.transfers), `${rate(t.per_hour.in)} · ${tokens(t.in.tokens)}`), metric("USD in", money(t.in.usd), rate(t.per_hour.in_usd, true)));
    if (dir !== "both") {
      cards.push(metric("Busiest " + (d.window.bucket_seconds === 3600 ? "hour" : "day"), t.busiest ? num.format(t.busiest.out + t.busiest.in) : "0", t.busiest ? utc(t.busiest.t) : "No transfers"));
      cards.push(t.internal.entity
        ? metric(`Moves to ${t.internal.entity}`, num.format(t.internal.transfers), `${money(t.internal.usd)} kept out of the totals`)
        : metric("Largest transfer", d.largest[0] ? money(d.largest[0].usd) : "N/A", d.largest[0] ? `${d.largest[0].symbol || short(d.largest[0].mint)} · ${utc(d.largest[0].t)}` : "No priced transfer"));
    }
    el.metricGrid.innerHTML = cards.join("");
  }

  function renderClock() {
    const k = state.data?.clock;
    el.clockPanel.hidden = !k;
    if (!k) return;
    const tok = k.token?.symbol || (k.token ? short(k.token.mint) : "");
    el.clockTitle.textContent = `Clock · ${k.destination}`;
    el.clockLine.textContent = `${tok || "Transfers"} sent to ${k.destination_kind === "address" ? short(k.destination) : `addresses Birdeye labels "${k.destination}"`}; transfers less than ${state.data.inputs.gap_hours} h apart are one batch.`;
    const names = { sending: "Sending now", due: "Due by its last gap", waiting: "Waiting", none: "No transfer in window" };
    el.clockStatus.textContent = names[k.status] || k.status;
    el.clockStatus.className = `status-label ${k.status === "sending" ? "ready" : k.status === "due" ? "partial" : ""}`;
    if (k.status === "none") {
      el.clockGrid.innerHTML = `<div class="empty-state wide"><strong>No transfer to ${esc(k.destination)} in this window.</strong><span>Try a longer window, another token, or check the spelling of the label.</span></div>`;
      el.batchBody.innerHTML = "";
      return;
    }
    const w = k.waiting;
    const cells = [
      ["Since the last transfer", duration(k.since_last_s), utc(k.last_transfer_at, true)],
      ["Last batch", `${amountFmt.format(k.last_batch.amount)} ${tok}`, `${money(k.last_batch.usd)} · ${k.last_batch.transfers} transfer(s)`],
      ["Gap before it", k.last_gap_days !== null ? `${num.format(k.last_gap_days)} days` : "First in window", k.median10_gap_days !== null ? `median ${num.format(k.median10_gap_days)} days` : "Needs two batches"],
      ["Next, at the last gap", k.next_if_last_gap ? utc(k.next_if_last_gap) : "N/A", k.next_if_median ? `at the median: ${utc(k.next_if_median)}` : "An estimate, not a schedule"],
      ["Waiting to move", w ? `${amountFmt.format(w.amount)} ${tok}` : "N/A", w ? `${money(w.usd)}${w.native !== null && w.wrapped !== null ? ` · ${amountFmt.format(w.native)} native + ${amountFmt.format(w.wrapped)} wrapped` : ""}${w.native_source === "solana-rpc" ? " · native from Solana RPC" : ""}` : "Balance unavailable"],
      ["In the window", `${amountFmt.format(k.totals.amount)} ${tok}`, `${money(k.totals.usd)} · ${k.totals.batches} batches`],
    ];
    el.clockGrid.innerHTML = cells.map(([a, b, c]) => `<div class="clock-cell"><span>${esc(a)}</span><strong>${esc(b)}</strong><small>${esc(c)}</small></div>`).join("");
    el.batchBody.innerHTML = k.batches.map((b) => `<tr><td>#${b.i}</td><td class="cell-time">${esc(utc(b.start, true))}</td><td class="numeric">${b.transfers}</td><td class="numeric money">${esc(amountFmt.format(b.amount))}</td><td class="numeric money">${esc(money(b.usd, false))}</td><td class="numeric">${b.gap_days !== null ? `${num.format(b.gap_days)} d` : "–"}</td><td>${b.to.map(walletLink).join(", ")}</td></tr>`).join("");
  }

  function renderChart() {
    const d = state.data;
    if (!d) { el.chart.innerHTML = state.loading ? `<div class="metric-skeleton"></div>` : ""; el.chartLegend.innerHTML = ""; return; }
    const hourly = d.window.bucket_seconds === 3600;
    el.chartTitle.textContent = hourly ? "Transfers by hour" : "Transfers by day";
    const series = d.series;
    const both = d.inputs.direction === "both";
    const showOut = d.inputs.direction !== "in", showIn = d.inputs.direction !== "out";
    const max = Math.max(1, ...series.map((b) => Math.max(showOut ? b.out : 0, showIn ? b.in : 0)));
    el.chartLine.textContent = `${series.length} ${hourly ? "hours" : "days"} (UTC); peak ${num.format(max)} transfers.${series.some((b) => !b.counted) ? " Faded bars were not counted (see the note above)." : ""}`;
    el.chartLegend.innerHTML = [showOut ? `<span><i class="sw out"></i>Out</span>` : "", showIn ? `<span><i class="sw in"></i>In</span>` : ""].join("");
    const W = 1000, H = 200, gap = series.length > 120 ? 0 : 2;
    const bw = W / series.length;
    const bars = series.map((b, i) => {
      const x = i * bw;
      const parts = [];
      const tip = `${utc(b.t, !hourly)}: ${showOut ? `${b.out} out (${money(b.out_usd)})` : ""}${both ? " · " : ""}${showIn ? `${b.in} in (${money(b.in_usd)})` : ""}`;
      if (both) {
        const ho = (b.out / max) * (H / 2 - 4), hi = (b.in / max) * (H / 2 - 4);
        parts.push(`<rect class="bar out" x="${x + gap / 2}" y="${H / 2 - ho}" width="${Math.max(1, bw - gap)}" height="${ho}"></rect>`);
        parts.push(`<rect class="bar in" x="${x + gap / 2}" y="${H / 2}" width="${Math.max(1, bw - gap)}" height="${hi}"></rect>`);
      } else {
        const v = showOut ? b.out : b.in;
        const h = (v / max) * (H - 4);
        parts.push(`<rect class="bar ${showOut ? "out" : "in"}" x="${x + gap / 2}" y="${H - h}" width="${Math.max(1, bw - gap)}" height="${h}"></rect>`);
      }
      return `<g class="${b.counted ? "" : "uncounted"}"><title>${esc(tip)}</title><rect class="hit" x="${x}" y="0" width="${bw}" height="${H}"></rect>${parts.join("")}</g>`;
    }).join("");
    const axis = both ? `<line class="axis" x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}"></line>` : `<line class="axis" x1="0" x2="${W}" y1="${H}" y2="${H}"></line>`;
    const first = series[0], last = series.at(-1);
    el.chart.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(el.chartTitle.textContent)}">${bars}${axis}</svg><div class="chart-axis"><span>${esc(utc(first.t, !hourly))}</span><span>${esc(utc(last.t, !hourly))}</span></div>`;
  }

  function renderTables() {
    const d = state.data;
    const rows = d?.tokens || [];
    el.tokensEmpty.hidden = !d || rows.length > 0;
    el.tokenBody.innerHTML = rows.map((r) => `<tr>
      <td><span class="token-id">${r.logo ? `<img class="logo" src="${esc(r.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}<b>${tokenName(r)}</b> <small class="muted">${esc(short(r.mint))}</small></span></td>
      <td class="numeric">${num.format(r.out.transfers)}</td><td class="numeric money">${r.out.transfers ? esc(amountFmt.format(r.out.amount)) : "–"}</td><td class="numeric money">${r.out.transfers ? esc(money(r.out.usd, false)) : "–"}</td>
      <td class="numeric">${num.format(r.in.transfers)}</td><td class="numeric money">${r.in.transfers ? esc(amountFmt.format(r.in.amount)) : "–"}</td><td class="numeric money">${r.in.transfers ? esc(money(r.in.usd, false)) : "–"}</td>
      <td class="numeric">${r.share_pct !== null ? `${num.format(r.share_pct)}%` : "–"}</td><td class="numeric cell-time">${esc(utc(r.last))}</td></tr>`).join("");
    el.largestBody.innerHTML = (d?.largest || []).map((w) => `<tr><td class="cell-time"><a class="mono-link" href="https://solscan.io/tx/${esc(w.tx)}" target="_blank" rel="noreferrer">${esc(utc(w.t))}</a></td><td>${esc(w.flow === "out" ? "→" : "←")} ${esc(w.symbol || short(w.mint))} <small class="muted">${esc(amountFmt.format(w.amount))}</small></td><td class="numeric money">${esc(money(w.usd, false))}</td><td>${party(w.counterparty, w.label)}</td></tr>`).join("") || `<tr><td colspan="4" class="empty-mini">No priced transfers.</td></tr>`;
    el.partiesBody.innerHTML = (d?.counterparties || []).map((p) => `<tr><td>${party(p.address, p.label)}</td><td>${p.flow === "out" ? "Sent to" : "Received from"}</td><td class="numeric">${num.format(p.transfers)}</td><td class="numeric money">${esc(money(p.usd, false))}</td></tr>`).join("") || `<tr><td colspan="4" class="empty-mini">No counterparties.</td></tr>`;
    el.partiesLine.textContent = d ? `Labels from Birdeye Wallet Identity (${d.meta.labelled} labelled).` : "Labels from Birdeye Wallet Identity.";
  }

  function render() {
    showFormNote();
    renderIdentity();
    renderState();
    renderCoverage();
    renderMetrics();
    renderClock();
    renderChart();
    renderTables();
  }

  /* ── events ── */
  el.form.addEventListener("submit", (event) => {
    event.preventDefault();
    const { config: typed, error } = Inputs.build(readForm());
    showFormError(error);
    if (!typed) return;
    const config = Inputs.ownTitle(typed, state.presets);
    const preset = state.presets.find((p) => p.id === el.presetSelect.value);
    const same = preset && JSON.stringify(Inputs.build(preset.inputs).config) === JSON.stringify(config);
    state.config = same ? { ...config, presetId: preset.id, eyebrow: preset.display?.eyebrow || "", lede: preset.display?.lede || "" } : { ...config, presetId: null, eyebrow: "", lede: "" };
    const key = Inputs.apiQuery(state.config).toString();
    el.titleInput.value = config.customTitle ? config.title : "";
    if (!same) el.presetSelect.value = "";
    history.replaceState(null, "", same ? `?preset=${preset.id}` : Inputs.toSearch(state.config));
    if (key === state.shownKey && state.data) { toast("This wallet and window are already on screen. Use Refresh numbers for fresh reads."); render(); return; }
    load({ run: !same });
  });
  el.refreshButton.addEventListener("click", () => load({ run: true }));
  el.presetSelect.addEventListener("change", () => {
    const preset = state.presets.find((p) => p.id === el.presetSelect.value);
    if (!preset) return;
    const { config, error } = Inputs.fromPreset(preset);
    showFormError(error);
    if (!config) return;
    state.config = config;
    renderForm(config);
    history.replaceState(null, "", `?preset=${preset.id}`);
    load();
  });

  (async () => {
    try {
      const { config, error, raw, presets } = await Inputs.resolve();
      state.presets = presets;
      state.config = config;
      renderForm(config, raw);
      showFormError(error);
      render();
      if (config) load();
    } catch {
      state.error = "Could not read the presets.";
      render();
    }
  })();
})();
