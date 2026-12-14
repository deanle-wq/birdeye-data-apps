// Chain Pulse: the modules of the source Dashboard as cards (the source's Pulse.tsx and cards.tsx, without React).
// The heartbeat polls a Solana RPC every 5 s (as in the source); the Birdeye cards load from api/pulse in one request;
// the featured mint's supply polls the RPC every 10 s. Polling stops while the browser tab is hidden.
// A preset loads on its own (GET). Other inputs, and Reload, start a live read from a button (POST, limited per visitor).
import * as Inputs from "./inputs.js";
import { getHeartbeatProfile } from "./heartbeat-motion.js";
import { mountParticles } from "./particles.js";

const SIGNUP_URL = "https://bds.birdeye.so/auth/sign-up?utm_source=deanlee&utm_medium=tool&utm_campaign=chain-pulse&utm_id=diy";
const HEARTBEAT_MS = 5_000;
const SUPPLY_MS = 10_000;
const START_FLAG = "chain-pulse:start"; // set by the Open button, so the page it opens starts the read
const CHAIN_NAMES = [["solana", "Solana"], ["ethereum", "Ethereum"], ["bsc", "BNB Chain"], ["base", "Base"], ["robinhood", "Robinhood Chain"]];
const CARD_LABELS = {
  heartbeat: "Heartbeat",
  market: "30-day pulse",
  transaction: "Transaction",
  account: "Account",
  "account-batch": "Account surface",
  inventory: "Token accounts",
  token: "Featured mint",
  "metadata-batch": "Metadata coverage",
};
const METRICS = [
  { key: "volume_usd", label: "Trading volume", short: "Volume", note: "USD traded inside each 1D bucket." },
  { key: "trade_count", label: "Trade count", short: "Trades", note: "Trades executed inside each 1D bucket." },
  { key: "active_trading_tokens", label: "Active tokens", short: "Tokens", note: "Tokens with at least one trade in the bucket." },
  { key: "stable_coin_market_cap", label: "Stablecoin market cap", short: "Stablecoins", note: "Stablecoin market cap at the bucket close." },
];

const $ = (selector, root = document) => root.querySelector(selector);
const esc = (v = "") => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const session = {
  get(key) { try { return sessionStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { sessionStorage.setItem(key, value); } catch { /* storage blocked: the Load button still works */ } },
  remove(key) { try { sessionStorage.removeItem(key); } catch { /* ignore */ } },
};

/* ── formatters (source) ── */
const formatCompact = (value, digits = 1) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: digits }).format(value);
const formatCurrency = (value, digits = 1) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: digits }).format(value);
const formatNumber = (value, digits = 2) => new Intl.NumberFormat("en-US", { maximumFractionDigits: digits }).format(value);
const formatPercent = (value) => (Number.isFinite(value) ? `${value >= 0 ? "+" : ""}${value.toFixed(1)}%` : "N/A");
const formatMetric = (value, metric) => (metric === "volume_usd" || metric === "stable_coin_market_cap" ? formatCurrency(value) : formatCompact(value));
const dayLabel = (timestamp, long = false) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: long ? "long" : "short", day: "numeric", year: long ? "numeric" : undefined }).format(new Date(timestamp * 1000));
const shortAddress = (value, head = 7, tail = 6) => (value.length > head + tail + 3 ? `${value.slice(0, head)}...${value.slice(-tail)}` : value);
function normalizedAmount(raw, decimals) {
  const negative = raw.startsWith("-");
  const unsigned = negative ? raw.slice(1) : raw;
  if (!decimals) return raw;
  const padded = unsigned.padStart(decimals + 1, "0");
  const whole = padded.slice(0, -decimals);
  const fraction = padded.slice(-decimals).slice(0, 6).replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}
function formatTokenAmount(raw, decimals, signed = false) {
  const value = Number(normalizedAmount(raw, decimals));
  const formatted = Math.abs(value) >= 1_000
    ? new Intl.NumberFormat("en-US", { notation: "compact", minimumFractionDigits: Math.abs(value) >= 1_000_000_000 ? 2 : 0, maximumFractionDigits: 2 }).format(value)
    : formatNumber(value, Math.min(4, decimals));
  return signed && value > 0 ? `+${formatted}` : formatted;
}
const big = (v) => {
  try { return BigInt(v || "0"); } catch { return 0n; }
};

/* ── links (source EntityLink, DocsLink, EndpointBadge); `inner` is HTML ── */
function explorerUrl(kind, value) {
  const encoded = encodeURIComponent(value);
  if (kind === "token") return `https://birdeye.so/token/${encoded}?chain=solana`;
  if (kind === "wallet") return `https://birdeye.so/solana/wallet-analyzer/${encoded}`;
  if (kind === "transaction") return `https://solscan.io/tx/${encoded}`;
  return `https://solscan.io/account/${encoded}`;
}
function entityLink(kind, value, inner, className = "") {
  const destination = kind === "token" || kind === "wallet" ? "Birdeye" : "Solscan";
  return `<a class="${esc(`entity-link ${className}`.trim())}" href="${esc(explorerUrl(kind, value))}" target="_blank" rel="noopener noreferrer" title="${esc(`View ${kind} on ${destination}: ${value}`)}">${inner}</a>`;
}
const docsLink = (doc, label = "Open docs") => `<a class="docs-button" href="${esc(doc.url)}" target="_blank" rel="noreferrer"><span>${esc(label)}</span><span aria-hidden="true">↗</span></a>`;
const endpointBadge = (doc) => `<span class="endpoint-badge"><b>${esc(doc.method)}</b><code>${esc(doc.path)}</code></span>`;
const endpoint = (doc, label = "Open endpoint docs") => `<div class="monitor-endpoint">${endpointBadge(doc)}${docsLink(doc, label)}</div>`;
const code = (v) => `<code>${esc(v)}</code>`;

/* ── market: the N-day pulse ── */
function trendChart(items, metric) {
  const values = items.map((item) => Number(item[metric] ?? 0));
  const min = Math.min(...values);
  const span = Math.max(1, Math.max(...values) - min);
  const [left, right, top, bottom] = [24, 696, 24, 196];
  const points = values.map((value, index) => ({ x: left + (index / Math.max(1, values.length - 1)) * (right - left), y: bottom - ((value - min) / span) * (bottom - top) }));
  const line = points.map((p, i) => `${i ? "L" : "M"}${p.x},${p.y}`).join(" ");
  const last = points[points.length - 1];
  const label = METRICS.find((m) => m.key === metric)?.label;
  return `<div class="trend-chart"><svg viewBox="0 0 720 230" role="img" aria-label="${esc(`${label} across ${items.length} daily buckets`)}">
    <defs><linearGradient id="trend-fill-${metric}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#00FFA3" stop-opacity="0.26"/><stop offset="100%" stop-color="#00FFA3" stop-opacity="0"/></linearGradient></defs>
    ${[0, 1, 2].map((i) => `<line x1="${left}" x2="${right}" y1="${top + ((bottom - top) / 2) * i}" y2="${top + ((bottom - top) / 2) * i}"/>`).join("")}
    <path d="${line} L${right},${bottom} L${left},${bottom} Z" fill="url(#trend-fill-${metric})" class="trend-area"/>
    <path d="${line}" class="trend-line"/>
    ${last ? `<circle cx="${last.x}" cy="${last.y}" r="5" class="trend-point"/>` : ""}
    <text x="${left}" y="222">${esc(dayLabel(items[0].unix_time))}</text>
    <text x="${right}" y="222" text-anchor="end">${esc(dayLabel(items[items.length - 1].unix_time))}</text>
  </svg></div>`;
}

function marketCard(data, metric) {
  const latest = data.items[data.items.length - 1];
  const previous = data.items[data.items.length - 2];
  const delta = (key) => {
    const before = Number(previous[key] ?? 0);
    return before ? ((Number(latest[key] ?? 0) - before) / before) * 100 : 0;
  };
  const selected = METRICS.find((m) => m.key === metric) ?? METRICS[0];
  const value = (key) => (latest[key] == null ? "—" : formatMetric(Number(latest[key]), key));
  return `<div class="metric-selector" role="group" aria-label="Select chain metric">
      ${METRICS.map((m) => `<button type="button" data-metric="${m.key}" class="${metric === m.key ? "active" : ""}" aria-pressed="${metric === m.key}"><span>${esc(m.short)}</span><strong>${esc(value(m.key))}</strong></button>`).join("")}
    </div>
    <div class="trend-board">
      <div class="trend-readout">
        <span>${esc(selected.label)}</span>
        <strong>${esc(value(metric))}</strong>
        <small class="${delta(metric) >= 0 ? "positive" : "negative"}">${esc(formatPercent(delta(metric)))} vs prior bucket</small>
        <p>${esc(selected.note)}</p>
        <code>${esc(dayLabel(latest.unix_time, true))} UTC</code>
      </div>
      ${trendChart(data.items, metric)}
    </div>
    <div class="section-link-row">${endpointBadge(data.doc)}${docsLink(data.doc, "Build this monitor")}</div>`;
}

/* ── transaction: the instruction path ── */
const decodedPayload = (ix) => `<details class="payload-disclosure"><summary>View decoded payload</summary><pre>${esc(JSON.stringify(ix.data_parsed ?? { program_id: ix.program_id, data: ix.data }, null, 2))}</pre></details>`;

function transactionCard(data, index) {
  const tx = data.transaction;
  const instructions = tx.instructions || [];
  const active = instructions[index] ?? instructions[0];
  return `<p class="pulse-subline">Signature ${entityLink("transaction", data.signature, code(shortAddress(data.signature, 10, 8)))} · slot ${esc(formatNumber(tx.slot, 0))} · ${instructions.length} instructions</p>
    <div class="instruction-track" role="group" aria-label="Transaction instructions">
      ${instructions.map((ix, i) => `<button type="button" data-index="${i}" class="${index === i ? "active" : ""}" aria-pressed="${index === i}"><span>${String(i + 1).padStart(2, "0")}</span><b>${esc(ix.name || "Raw instruction")}</b><small>${esc(ix.program || shortAddress(ix.program_id || "Unknown"))}</small></button>`).join("")}
    </div>
    ${active ? `<div class="instruction-focus">
      <div class="focus-copy">
        <span>Selected instruction</span>
        <h3>${esc(active.name || "Raw program instruction")}</h3>
        <p>${esc(active.program || "Program not labeled in this response.")}</p>
        ${active.program_id ? entityLink("account", active.program_id, code(active.program_id), "focus-program-link") : "<code>Program ID unavailable</code>"}
        ${decodedPayload(active)}
      </div>
      <div class="execution-facts">
        <div><span>Compute consumed</span><strong>${esc(formatCompact(tx.compute_units_consumed, 2))}</strong></div>
        <div><span>Fee</span><strong>${(tx.fee / 1e9).toFixed(6)} SOL</strong></div>
        <div><span>Balance changes</span><strong>${(tx.sol_balance_changes?.length || 0) + (tx.token_balance_changes?.length || 0)}</strong></div>
        <div><span>Logs captured</span><strong>${esc(tx.log_messages_total)}</strong></div>
      </div>
    </div>` : `<p class="pulse-subline">This transaction has no instructions in Birdeye's response.</p>`}
    <div class="section-link-row">${endpointBadge(data.doc)}${docsLink(data.doc, "Build this view")}</div>`;
}

/* ── account: single account health ── */
function accountCard(data) {
  const a = data.detail;
  return `<div class="monitor-panel-head">
      <div><span>Single account health</span><h3>${esc(a.name || a.program || "Account")}</h3></div>
      <span class="monitor-status ${a.decode_error ? "monitor-status-warn" : "monitor-status-good"}"><i aria-hidden="true"></i>${a.data_parsed ? "Decoded" : a.decode_error ? "Decode error" : "Raw"}</span>
    </div>
    <p>Track whether one address resolves, who owns it, and whether the response is a wallet, program, or decoded program state.</p>
    ${entityLink("account", data.address, code(data.address), "monitor-address")}
    <div class="monitor-primary-stat">
      <div><span>Native balance</span><strong>${(Number(a.lamports || 0) / 1e9).toFixed(6)}<small> SOL</small></strong></div>
      <div><span>Decoded by</span><strong>${esc(a.program || "Unlabeled")}</strong></div>
    </div>
    <div class="health-checks">
      <div><span>Owner program</span>${a.owner ? entityLink("account", a.owner, code(shortAddress(a.owner, 8, 7))) : "<code>Unavailable</code>"}</div>
      <div><span>On curve</span><b>${a.is_on_curve ? "Yes" : "No"}</b></div>
      <div><span>Executable</span><b>${a.executable ? "Yes" : "No"}</b></div>
    </div>
    <details class="payload-disclosure"><summary>View parsed account state</summary><pre>${esc(JSON.stringify(a.data_parsed ?? {}, null, 2))}</pre></details>
    ${endpoint(data.doc)}`;
}

/* ── account-batch: the transaction's account surface ── */
function accountBatchCard(data) {
  const entries = Object.entries(data.batch);
  const resolved = entries.filter(([, a]) => a !== null);
  const total = Math.max(1, entries.length);
  const lamports = resolved.reduce((s, [, a]) => s + big(a?.lamports), 0n);
  const signals = [
    ["Resolved", resolved.length],
    ["Decoded state", resolved.filter(([, a]) => a?.data_parsed).length],
    ["Executable", resolved.filter(([, a]) => a?.executable).length],
    ["On-curve", resolved.filter(([, a]) => a?.is_on_curve).length],
  ];
  return `<div class="monitor-panel-head">
      <div><span>Transaction account surface</span><h3>Resolve the whole touch set.</h3></div>
      <span class="monitor-status ${resolved.length === entries.length ? "monitor-status-good" : "monitor-status-warn"}"><i aria-hidden="true"></i>${entries.length - resolved.length} unresolved</span>
    </div>
    <div class="coverage-score"><strong>${((resolved.length / total) * 100).toFixed(1)}%</strong><span>account response coverage (${resolved.length} of ${entries.length} sent)</span></div>
    <div class="coverage-bar" aria-label="Account response coverage"><span style="--coverage: ${resolved.length / total}"></span></div>
    <div class="batch-signal-list">
      ${signals.map(([label, value]) => `<div><span>${esc(label)}</span><div><i style="--signal: ${value / total}"></i></div><strong>${value}</strong></div>`).join("")}
    </div>
    <p class="monitor-note">${esc(formatNumber(Number(lamports) / 1e9, 2))} SOL observed across ${resolved.length} returned accounts.</p>
    ${endpoint(data.doc)}`;
}

/* ── inventory: owner token accounts ── */
function inventoryCard(data) {
  const accounts = [...data.accounts].sort((a, b) => (big(b.amount) > big(a.amount) ? 1 : big(b.amount) < big(a.amount) ? -1 : 0));
  const funded = accounts.filter((a) => big(a.amount) !== 0n).length;
  const frozen = accounts.filter((a) => a.state === "frozen").length;
  const rows = accounts.map((account) => {
    const m = data.metadata[account.mint];
    return `<div class="inventory-row" role="row">
      <span role="cell">${entityLink("token", account.mint, `<b>${esc(m?.symbol || "Unknown")}</b><small>${esc(m?.name || shortAddress(account.mint))}</small>`, "entity-link-block")}</span>
      <span class="inventory-account-cell" role="cell">${entityLink("account", account.token_account, code(shortAddress(account.token_account, 7, 6)))}</span>
      <span role="cell"><i class="state-dot state-dot-${esc(account.state)}" aria-hidden="true"></i>${esc(account.state)}</span>
      <strong class="${big(account.amount) !== 0n ? "positive" : ""}" role="cell">${esc(normalizedAmount(account.amount, account.decimals))}</strong>
    </div>`;
  }).join("");
  return `<div class="monitor-panel-head inventory-heading">
      <div><span>Owner token account monitor</span><h3>See funded positions and dormant accounts.</h3></div>
      <div class="inventory-summary">
        <div><span>Funded</span><strong>${funded}</strong></div>
        <div><span>Zero balance</span><strong>${accounts.length - funded}</strong></div>
        <div><span>Frozen</span><strong>${frozen}</strong></div>
      </div>
    </div>
    ${entityLink("wallet", data.owner, code(data.owner), "monitor-address")}
    ${accounts.length ? `<div class="inventory-table" role="table" aria-label="Owner token accounts">
      <div class="inventory-row inventory-row-head" role="row"><span role="columnheader">Token</span><span role="columnheader">Token account</span><span role="columnheader">State</span><span role="columnheader">Balance</span></div>
      ${rows}
    </div>` : `<p class="pulse-subline">This owner has no token accounts.</p>`}
    ${endpoint(data.doc)}`;
}

/* ── token: featured mint identity (+ live supply from the RPC feed) ── */
function tokenCard(data, supply, supplyStatus) {
  const t = data.metadata;
  const live = supply?.items.find((i) => i.mint === data.address);
  const raw = live?.amount || t.supply || "0";
  const decimals = live?.decimals ?? Number(t.decimals || 0);
  const delta = live && typeof t.supply === "string" ? big(live.amount) - big(t.supply) : null;
  const supplyLine = live
    ? `Solana RPC · slot ${esc(formatNumber(live.slot || 0, 0))}${delta !== null ? ` · <b class="${delta >= 0n ? "positive" : "negative"}">${esc(formatTokenAmount(delta.toString(), decimals, true))}</b> vs Birdeye read` : ""}`
    : esc(`${decimals} decimals · Birdeye supply (${supplyStatus === "stale" ? "RPC stale" : supplyStatus === "paused" ? "RPC paused" : "RPC connecting"})`);
  const authority = (label, value) => `<div><span>${label}</span><strong>${value ? "Present" : "Revoked"}</strong>${value ? entityLink("account", value, code(shortAddress(value))) : "<code>—</code>"}</div>`;
  return `<div class="monitor-panel-head">
      <div><span>Featured mint identity</span><h3>${esc(t.name || "Unnamed token")}</h3></div>
      <span class="token-symbol">${esc(t.symbol || "—")}</span>
    </div>
    ${entityLink("token", data.address, code(data.address), "monitor-address")}
    <div class="token-supply"><span>Current mint supply</span><strong>${esc(formatTokenAmount(raw, decimals))}</strong><small>${supplyLine}</small></div>
    <div class="authority-grid">
      ${authority("Mint authority", t.mint_authority)}
      ${authority("Freeze authority", t.freeze_authority)}
      <div><span>Metadata</span><strong>${t.is_mutable ? "Mutable" : "Immutable"}</strong>${code(t.key || "No metadata key")}</div>
    </div>
    ${endpoint(data.doc)}`;
}

/* ── metadata-batch: coverage of the mints this case touches ── */
function metadataBatchCard(data) {
  const entries = Object.entries(data.batch);
  const resolved = entries.filter(([, m]) => m !== null);
  const total = Math.max(1, entries.length);
  const missing = entries.length - resolved.length;
  return `<div class="monitor-panel-head">
      <div><span>Metadata coverage monitor</span><h3>Know where labels go dark.</h3></div>
      <span class="monitor-status ${missing === 0 ? "monitor-status-good" : "monitor-status-warn"}"><i aria-hidden="true"></i>${missing} missing</span>
    </div>
    <div class="metadata-coverage-readout"><strong>${((resolved.length / total) * 100).toFixed(0)}%</strong><span>mints resolved with readable metadata (${resolved.length} of ${entries.length})</span></div>
    <div class="coverage-bar" aria-label="Token metadata coverage"><span style="--coverage: ${resolved.length / total}"></span></div>
    <div class="metadata-health-grid">
      <div><span>Resolved</span><strong>${resolved.length}</strong></div>
      <div><span>With URI</span><strong>${resolved.filter(([, m]) => Boolean(m.uri)).length}</strong></div>
      <div><span>Immutable</span><strong>${resolved.filter(([, m]) => m.is_mutable === false).length}</strong></div>
    </div>
    <div class="metadata-matrix" aria-label="Mint metadata response matrix">
      ${entries.map(([mint, m]) => `<div class="${m ? "resolved" : "missing"}"><i aria-hidden="true"></i>${entityLink("token", mint, `<span>${esc(m?.symbol || "No metadata")}</span>${code(shortAddress(mint, 4, 4))}`, "metadata-token-link")}</div>`).join("")}
    </div>
    ${endpoint(data.doc)}`;
}

/* ── polling that stops while the tab is hidden ── */
function poll(fn, everyMs, onPause) {
  let timer = 0;
  let running = false;
  const tick = async () => {
    timer = 0;
    if (document.hidden) return;
    running = true;
    try { await fn(); } finally {
      running = false;
      if (!document.hidden && !timer) timer = window.setTimeout(tick, everyMs);
    }
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      window.clearTimeout(timer);
      timer = 0;
      onPause?.();
    } else if (!timer && !running) void tick();
  });
  void tick();
}

/* ── heartbeat card (source hero) ── */
function heartbeatShell(title) {
  return `<section class="heartbeat-hero pulse-card" id="card-heartbeat" aria-labelledby="heartbeat-title">
    <div class="heartbeat-copy">
      <div class="heartbeat-kicker-row">
        <span class="heartbeat-kicker">Solana transaction heartbeat</span>
        <span class="heartbeat-status heartbeat-status-connecting" id="hbStatus" aria-live="polite"><i aria-hidden="true"></i><span>Connecting</span></span>
      </div>
      <h1 id="heartbeat-title">${esc(title)}</h1>
      <p>A new CU reading moves the load bar and triggers one SOL heartbeat.</p>
      <div class="compute-readout">
        <span>Compute units consumed</span>
        <strong class="compute-value" id="hbValue" aria-live="polite">—<small>CU</small></strong>
        <p id="hbLine">Waiting for the first confirmed transaction…</p>
        <div class="compute-bar" id="hbMeter" role="meter" aria-label="Transaction compute utilization" aria-valuemin="0" aria-valuemax="1" aria-valuenow="0"><span style="--compute-load: 0"></span></div>
        <div class="compute-delta" id="hbDelta" hidden></div>
      </div>
    </div>
    <div class="heartbeat-endpoint"><span class="endpoint-badge"><b>RPC</b><code>getSignaturesForAddress · getTransaction</code></span></div>
    <div class="heartbeat-visual">
      <div class="particle-stage particle-stage-loading" id="particleStage" role="img" aria-label="A slowly orbiting 3D Solana particle mark whose event-driven heartbeat becomes denser and stronger as transaction compute utilization rises">
        <canvas aria-hidden="true"></canvas>
        <div class="particle-fallback" aria-hidden="true"><span></span><span></span><span></span></div>
        <div class="particle-loading" aria-hidden="true">Measuring compute load</div>
      </div>
    </div>
    <div class="heartbeat-legend"><span>Heartbeat intensity</span><strong id="hbIntensity">0.0%</strong><small id="hbProfile">No CU change. 1-beat profile armed.</small></div>
    <div class="heartbeat-stats" aria-label="Transaction compute context">
      <div><span>Slot</span><strong id="hbSlot">—</strong><small>Solana RPC sample</small></div>
      <div><span>Requested limit</span><strong id="hbLimit">—</strong><small>ComputeBudget instruction</small></div>
      <div><span>Cost estimate</span><strong id="hbCost">—</strong><small>transaction metadata</small></div>
      <div><span>Headroom</span><strong id="hbHeadroom">—</strong><small>limit minus consumed</small></div>
      <div><span>Instructions</span><strong id="hbIx">—</strong><small id="hbSig">—</small></div>
    </div>
  </section>`;
}

function startHeartbeat(chain) {
  const particles = mountParticles($("#particleStage"));
  particles.update(0, 0);
  let previous = null;
  let changePct = 0;
  let last = "";
  let error = null;
  let reading = null;

  const setStatus = (status) => {
    $("#hbStatus").className = `heartbeat-status heartbeat-status-${status}`;
    $("#hbStatus span").textContent = status === "live" ? "Live · 5s" : status === "stale" ? "RPC stale" : status === "paused" ? "Paused" : "Connecting";
  };
  const render = () => {
    const consumed = reading?.computeConsumed ?? 0;
    const limit = reading?.computeLimit ?? 1;
    const utilization = Math.min(1, consumed / Math.max(1, limit));
    const profile = getHeartbeatProfile(utilization);
    particles.update(consumed, utilization);
    // a new element restarts the reading animation (the source keyed it by signature)
    $("#hbValue").outerHTML = `<strong class="compute-value" id="hbValue" aria-live="polite">${reading ? esc(formatCompact(consumed, 1)) : "—"}<small>CU</small></strong>`;
    $("#hbLine").textContent = reading
      ? `slot ${formatNumber(reading.slot, 0)} · ${(utilization * 100).toFixed(1)}% of ${formatCompact(limit, 1)} requested limit`
      : error ? `No reading: ${error}` : "Waiting for the first confirmed transaction…";
    const meter = $("#hbMeter");
    meter.setAttribute("aria-valuemax", String(limit));
    meter.setAttribute("aria-valuenow", String(consumed));
    meter.firstElementChild.style.setProperty("--compute-load", String(utilization));
    const delta = $("#hbDelta");
    if (reading) {
      const estimateDelta = consumed - reading.costEstimate;
      const estimateDeltaPct = (estimateDelta / Math.max(1, reading.costEstimate)) * 100;
      delta.hidden = false;
      delta.innerHTML = `<b class="${estimateDelta <= 0 ? "positive" : "negative"}">${esc(formatPercent(estimateDeltaPct))}</b><span>${estimateDelta <= 0 ? "below" : "above"} transaction cost estimate · ${esc(formatCompact(Math.abs(estimateDelta), 1))} CU delta</span>`;
    }
    $("#hbIntensity").textContent = `${(utilization * 100).toFixed(1)}%`;
    $("#hbProfile").textContent = changePct === 0
      ? `No CU change. ${profile.beatCount}-beat profile armed.`
      : `${profile.beatCount}-beat ${profile.intensityLabel}-intensity burst from ${formatPercent(changePct)} CU change`;
    $("#hbSlot").textContent = reading ? formatNumber(reading.slot, 0) : "—";
    $("#hbLimit").textContent = reading ? `${formatCompact(limit, 1)} CU` : "—";
    $("#hbCost").textContent = reading ? formatCompact(reading.costEstimate, 1) : "—";
    $("#hbHeadroom").textContent = reading ? `${formatCompact(Math.max(0, limit - consumed), 1)} CU` : "—";
    $("#hbIx").textContent = reading?.instructionCount ?? "—";
    $("#hbSig").innerHTML = reading ? entityLink("transaction", reading.signature, esc(shortAddress(reading.signature, 5, 4))) : "—";
  };

  poll(async () => {
    try {
      const q = new URLSearchParams({ chain });
      if (last) q.set("exclude", last);
      const response = await fetch(`api/heartbeat?${q}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.data) throw new Error(payload.error || "Heartbeat request failed");
      last = payload.data.signature;
      if (previous !== null) changePct = ((payload.data.computeConsumed - previous) / Math.max(1, previous)) * 100;
      previous = payload.data.computeConsumed;
      reading = payload.data;
      error = null;
      setStatus("live");
    } catch (e) {
      error = e instanceof Error ? e.message : "Heartbeat request failed";
      setStatus("stale");
    }
    render();
  }, HEARTBEAT_MS, () => setStatus("paused"));
}

/* ── page ── */
const state = { config: null, presets: [], error: null, cards: {}, capturedAt: null, loading: false, routeError: null, needsStart: null, limits: null, supply: null, supplyStatus: "connecting", metric: "volume_usd", txIndex: 0 };
const supported = () => Inputs.SUPPORTED_CHAINS.includes(state.config.chain);
const show = (id) => state.config.cards.includes(id);
const birdeyeCards = () => state.config.cards.filter((c) => c !== "heartbeat");

function frame(id, render) {
  const result = state.cards[id];
  if (!result) return `<p class="pulse-subline">${state.loading ? "Loading from Birdeye…" : state.needsStart ? "Press Load to read this card." : "Not loaded."}</p>`;
  if (!result.ok) return `<p class="pulse-card-error">${esc(result.error)}</p>`;
  return render(result.data);
}

const RENDER = {
  market: () => frame("market", (d) => marketCard(d, state.metric)),
  transaction: () => frame("transaction", (d) => transactionCard(d, state.txIndex)),
  account: () => frame("account", accountCard),
  "account-batch": () => frame("account-batch", accountBatchCard),
  inventory: () => frame("inventory", inventoryCard),
  token: () => frame("token", (d) => tokenCard(d, state.supply, state.supplyStatus)),
  "metadata-batch": () => frame("metadata-batch", metadataBatchCard),
};

function renderCard(id) {
  const body = $(`#body-${id}`);
  if (body) body.innerHTML = RENDER[id]();
}

function renderStatus() {
  const n = birdeyeCards().length;
  const ok = birdeyeCards().filter((id) => state.cards[id]?.ok).length;
  const text = state.error ? "Invalid input" : !supported() ? "Solana only" : state.loading ? "Loading cards" : state.needsStart ? "Waiting for Load" : state.routeError ? "No data" : n ? `Live · ${ok} of ${n} Birdeye cards` : "Heartbeat only";
  const status = $("#pulseStatus");
  status.className = `pulse-status ${state.error || state.routeError || state.needsStart ? "warn" : state.loading ? "" : "live"}`;
  $("#pulseStatusText").textContent = text;
  $("#reloadBtn").disabled = state.loading || Boolean(state.error) || !supported() || !n;
  const captured = state.capturedAt ? `Live read · ${state.capturedAt.replace("T", " ").slice(0, 19)} UTC` : state.loading ? "Loading…" : "Not loaded";
  const snap = $("#snapshotStatus");
  if (snap) snap.lastChild.textContent = captured;
  const rail = $("#railRead");
  if (rail) rail.textContent = state.capturedAt || "—";
}

function renderBanners() {
  const box = $("#banners");
  if (!box) return;
  const c = state.config;
  const parts = [];
  if (state.error) parts.push(`<div class="pulse-banner" role="alert">${esc(state.error)}</div>`);
  else if (!supported()) {
    parts.push(`<div class="pulse-banner info" role="status">Birdeye serves these cards on Solana only: the Blockchain Data API and Market Metrics answer &ldquo;Chain ${esc(c.chain)} is not supported yet&rdquo;, and the heartbeat reads a Solana RPC. Pick Solana in the chain menu.</div>`);
  } else {
    if (state.routeError) parts.push(`<div class="pulse-banner" role="alert">${esc(state.routeError)}</div>`);
    if (state.needsStart) parts.push(`<div class="pulse-banner info pulse-start" role="status"><span>${esc(state.needsStart)}</span><button type="button" class="nav-cta" id="startBtn"${state.loading ? " disabled" : ""}>Load</button></div>`);
    if (c.display.note) parts.push(`<p class="pulse-note">${esc(c.display.note)}</p>`);
  }
  box.innerHTML = parts.join("");
}

function renderLimits() {
  const l = state.limits;
  const el = $("#railLimits");
  if (!el) return;
  el.textContent = l
    ? `2-${l.days_max} days · ${l.accounts_max} accounts · ${l.mints_max} mints · ${l.live_reads_per_hour} live reads an hour per visitor`
    : "2-60 days · 40 accounts · 100 mints";
}

function renderAll() {
  renderStatus();
  renderBanners();
  renderLimits();
  for (const id of birdeyeCards()) renderCard(id);
}

async function load(start = false) {
  if (state.loading || state.error || !supported() || !birdeyeCards().length) return;
  state.loading = true;
  renderAll();
  try {
    const c = state.config;
    const q = new URLSearchParams({ chain: c.chain, cards: birdeyeCards().join(","), days: String(c.days) });
    if (c.signature) q.set("signature", c.signature);
    if (c.account) q.set("account", c.account);
    if (c.token) q.set("token", c.token);
    if (c.owner) q.set("owner", c.owner);
    const response = await fetch(`api/pulse?${q}`, { method: start ? "POST" : "GET", cache: "no-store" });
    const body = await response.json().catch(() => ({}));
    if (body.limits) state.limits = body.limits;
    if (response.status === 409 && body.start_required) {
      state.needsStart = body.error;
      state.routeError = null;
      return;
    }
    if (!response.ok) throw new Error(body.error || `The pulse API answered ${response.status}.`);
    state.cards = body.cards || {};
    state.capturedAt = body.captured_at || null;
    state.routeError = null;
    state.needsStart = null;
  } catch (e) {
    state.routeError = e instanceof Error ? e.message : "The pulse API failed.";
  } finally {
    state.loading = false;
    renderAll();
  }
}

function startSupply() {
  const c = state.config;
  if (state.error || !supported() || !show("token") || !c.token) return;
  poll(async () => {
    try {
      const response = await fetch(`api/mint-supply?${new URLSearchParams({ chain: c.chain, mints: c.token })}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.data) throw new Error(payload.error || "Mint supply request failed");
      state.supply = payload.data;
      state.supplyStatus = "live";
    } catch {
      state.supplyStatus = "stale";
    }
    renderCard("token");
  }, SUPPLY_MS, () => { state.supplyStatus = "paused"; });
}

function pageShell() {
  const c = state.config;
  const options = state.presets.map((p) => `<option value="${esc(p.id)}"${p.id === c.presetId ? " selected" : ""}>${esc(p.label)}</option>`).join("");
  const field = (name, label, value, cls = "") => `<label${cls ? ` class="${cls}"` : ""}>${label}<input name="${name}" value="${esc(value || "")}" spellcheck="false" autocomplete="off"></label>`;
  const panel = (id, className) => (show(id) ? `<article class="monitor-panel pulse-card ${className}" id="card-${id}"><div id="body-${id}"></div></article>` : "");
  const stateCards = ["account", "account-batch", "inventory", "token", "metadata-batch"].some(show);
  const main = !state.error && supported() ? `<main id="top">
      ${show("heartbeat") ? heartbeatShell(c.display.title || "Watch Solana execute.") : ""}
      ${show("market") ? `<section class="trend-section pulse-card" id="card-market"><header class="section-header"><h2>The ${c.days}-day pulse</h2><p>Pick one signal. The chart changes without changing the question.</p></header><div id="body-market"></div></section>` : ""}
      ${show("transaction") ? `<section class="transaction-section pulse-card" id="card-transaction"><header class="section-header"><h2>One transaction. Its execution path.</h2><p>Select a step to see the decoded program call. Raw payload stays one click away.</p></header><div id="body-transaction"></div></section>` : ""}
      ${stateCards ? `<section class="state-section" id="state" aria-labelledby="state-title">
        <header class="section-header state-header">
          <h2 id="state-title">Monitor the state behind the transaction.</h2>
          <p>Account health, transaction account coverage, owner inventory, token identity and metadata quality, each from one Birdeye endpoint.</p>
          <div class="snapshot-status" id="snapshotStatus"><i aria-hidden="true"></i>Not loaded</div>
        </header>
        <div class="account-monitor-grid">${panel("account", "account-detail-monitor")}${panel("account-batch", "account-batch-monitor")}</div>
        ${panel("inventory", "inventory-monitor")}
        <div class="token-monitor-grid">${panel("token", "token-detail-monitor")}${panel("metadata-batch", "metadata-batch-monitor")}</div>
      </section>` : ""}
      <section class="snapshot-rail" aria-label="Provenance">
        <div><span>Cards</span><strong>${esc(c.cards.map((id) => CARD_LABELS[id]).join(" · "))}</strong></div>
        <div><span>Birdeye read</span><strong id="railRead">—</strong></div>
        <div><span>Limits</span><strong id="railLimits"></strong></div>
      </section>
    </main>` : "";
  return `<div class="page-shell">
    <header class="site-nav">
      <a class="brand-link" href="${SIGNUP_URL}" target="_blank" rel="noreferrer" aria-label="Create a Birdeye Data account"><img src="assets/logos/Birdeye_Data_Horizontal_Light.svg" alt="birdeye data"></a>
      <div class="pulse-title"><strong>Chain Pulse</strong><span class="pulse-status" id="pulseStatus"><i aria-hidden="true"></i><span id="pulseStatusText">Loading</span></span></div>
      <div class="pulse-actions">
        <button type="button" class="pulse-reload" id="reloadBtn" title="Reads the cards live again (counts toward the live-read limit)">Reload</button>
        <a class="nav-cta" href="${SIGNUP_URL}" target="_blank" rel="noreferrer">Try Birdeye Data for free</a>
      </div>
    </header>
    <form class="pulse-inputs" id="inputsForm" aria-label="Inputs">
      <label>Preset<select name="preset" id="presetSelect">${options}<option value="custom"${c.presetId ? "" : " selected"}>Custom…</option></select></label>
      <label>Chain<select name="chain">${CHAIN_NAMES.map(([id, name]) => `<option value="${id}"${id === c.chain ? " selected" : ""}${Inputs.SUPPORTED_CHAINS.includes(id) ? "" : " disabled"}>${esc(name)}${Inputs.SUPPORTED_CHAINS.includes(id) ? "" : " (not supported yet)"}</option>`).join("")}</select></label>
      ${field("signature", "Transaction signature", c.signature, "grow")}
      ${field("account", "Featured account", c.account)}
      ${field("token", "Featured mint", c.token)}
      ${field("owner", "Owner (empty = signer)", c.owner)}
      <label class="narrow">Days<input name="days" type="number" min="2" max="${Inputs.MAX_DAYS}" value="${esc(c.days)}"></label>
      <button type="submit" class="nav-cta">Open</button>
    </form>
    <div id="banners"></div>
    ${main}
    <footer class="site-footer">
      <a class="brand-link" href="${SIGNUP_URL}" target="_blank" rel="noreferrer" aria-label="Create a Birdeye Data account"><img src="assets/logos/Birdeye_Data_Horizontal_Light.svg" alt="birdeye data"></a>
      <p>Chain Pulse reads Birdeye Blockchain Data and Market Metrics live on the server; the heartbeat and supply feed read a Solana RPC. The presets load on their own; your own inputs and Reload start a live read from a button, a few an hour per visitor.</p>
      <div><a href="https://docs.birdeye.so/" target="_blank" rel="noreferrer">Documentation</a><a href="https://birdeye.so/data-api" target="_blank" rel="noreferrer">Data API</a></div>
    </footer>
  </div>`;
}

function bind() {
  const c = state.config;
  $("#presetSelect").addEventListener("change", (event) => {
    if (event.target.value !== "custom") window.location.search = `?preset=${encodeURIComponent(event.target.value)}`;
  });
  $("#inputsForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const q = new URLSearchParams(window.location.search);
    const current = { chain: c.chain, signature: c.signature, account: c.account, token: c.token, owner: c.owner, days: String(c.days) };
    for (const key of Object.keys(current)) {
      const value = String(form.get(key) ?? "").trim();
      if (value !== current[key]) q.set(key, value);
    }
    // an explicit Open starts the read on the page it opens; a shared link alone does not
    session.set(START_FLAG, `?${q}`);
    window.location.search = `?${q}`;
  });
  $("#reloadBtn").addEventListener("click", () => load(true));
  document.addEventListener("click", (event) => {
    if (event.target.closest("#startBtn")) { void load(true); return; }
    const metric = event.target.closest("#body-market [data-metric]");
    if (metric) { state.metric = metric.dataset.metric; renderCard("market"); return; }
    const step = event.target.closest("#body-transaction [data-index]");
    if (step) { state.txIndex = Number(step.dataset.index); renderCard("transaction"); }
  });
}

(async () => {
  let loaded;
  try {
    loaded = await Inputs.loadPresets();
  } catch (error) {
    document.body.innerHTML = `<div class="pulse-banner" role="alert">Could not load the presets: ${esc(error.message)}</div>`;
    return;
  }
  const { config, error } = Inputs.resolve(new URLSearchParams(window.location.search), loaded.presets, loaded.defaultId);
  Object.assign(state, { config, error, presets: loaded.presets });
  document.title = config.presetId && config.display.title ? `${config.display.title} · Chain Pulse` : "Chain Pulse · Birdeye Data";
  $("#root").innerHTML = pageShell();
  bind();
  renderAll();
  if (state.error || !supported()) return;
  if (show("heartbeat")) startHeartbeat(config.chain);
  startSupply();
  const startFlag = session.get(START_FLAG);
  session.remove(START_FLAG);
  await load();
  if (state.needsStart && startFlag === window.location.search) await load(true);
})();
