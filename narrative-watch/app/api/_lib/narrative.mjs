// Narrative Watch engine: counts every new launchpad token whose name or ticker matches a theme,
// on Solana and BNB Chain, from a baseline before the start time until now (or a fixed end).
// Built from the SAFU Watch pipeline; every case-specific constant (themes, start time, baseline,
// search words, chains) now comes from a config object made by inputs.mjs.
//
// Source of both censuses: Birdeye `/defi/v3/token/meme/list`, walked forward by creation time from a
// saved cursor. Its `keyword` parameter is ignored, so names are matched here. One Birdeye key is all
// a count needs.
// - BNB Chain, library: the list carries creation times for Flap and four.meme since December 2026
//   (checked 2026-12-12 against the launchpads' own events: 27 of 27). The engine read those events
//   from a BSC RPC, and the saved presets were counted that way; the reader was removed because public
//   endpoints keep minutes of history and free ones stop mid-count. One source now, the same as Solana.
// A third list, older tokens that woke up after the start, comes from Birdeye search because those
// tokens were created before the census window.

import fs from "node:fs";
import { birdeye } from "./birdeye.mjs";

const DAY = 86_400;
const PAGE = 100; // meme/list caps a page at 100
const TABLE_ROWS = 50;
const REVIVED_ROWS = 8;
const MAX_CONFIGS = 12; // registries kept in memory per server instance
const MAX_BSC_REFRESH = 300; // BNB Chain rows re-priced per build (library build: caps cold starts)

/* ── themes ── */
/** The theme id a token belongs to, from its name and ticker, or null. First match wins. */
export function themeOf(cfg, name, symbol) {
  const s = `${name || ""} ${symbol || ""}`;
  return cfg.themes.find((t) => t.re.test(s))?.id || null;
}

/* ── parsing ── */
export function finite(value) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
const round = (v, d = 0) => (finite(v) === null ? null : Math.round(finite(v) * 10 ** d) / 10 ** d);

/** Volume since creation from the widest Birdeye window that covers the whole life, else unknown. */
export function volumeSinceLaunch({ created, now, volume7d, volume30d }) {
  if (!created) return null;
  const age = now - created;
  if (age < 7 * DAY) return finite(volume7d);
  if (age < 30 * DAY) return finite(volume30d);
  return null;
}

/* ── images ── */
// ipfs.io and dweb.link refuse cross-site embedding (CORP same-origin), so IPFS logos are
// re-pointed to gateways that allow it.
const CID = /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{50,})$/;
const IPFS_GATEWAYS = ["https://ipfs.filebase.io/ipfs/", "https://gateway.pinata.cloud/ipfs/"];

export function ipfsPath(url) {
  if (!url || typeof url !== "string") return null;
  if (url.startsWith("ipfs://")) return url.slice(7).replace(/^ipfs\//, "") || null;
  let u;
  try { u = new URL(url); } catch { return null; }
  const sub = u.hostname.match(/^([a-z0-9]+)\.ipfs\./i);
  if (sub && CID.test(sub[1])) return sub[1] + (u.pathname === "/" ? "" : u.pathname);
  const p = u.pathname.match(/^\/ipfs\/([^/]+)(\/.*)?$/);
  if (p && CID.test(p[1])) return p[1] + (p[2] || "");
  return null;
}

// Logos hosted on a secondary data provider's CDN are not shown (same rule as Buffett On-Chain):
// the token falls back to its monogram.
const FOREIGN_LOGO = /gmgn\.ai/i; // also when wrapped in another URL

export function imageCandidates(...urls) {
  const out = [];
  for (const url of urls) {
    if (!url || typeof url !== "string") continue;
    if (FOREIGN_LOGO.test(url)) continue;
    const cid = ipfsPath(url);
    if (cid) IPFS_GATEWAYS.forEach((g) => out.push(g + cid));
    else if (/^https?:\/\//.test(url)) out.push(url.replace(/^http:\/\//, "https://"));
  }
  return [...new Set(out)];
}

/* ── registry ── */
export function emptyRegistry(cfg) {
  return {
    start_unix: cfg.start,
    baseline_unix: cfg.baselineStart,
    solana: { cursor: cfg.baselineStart, boundary: [], launches_before: 0, launches_after: 0 },
    bsc: { launches_before: 0, launches_after: 0, platforms: {}, flap_nonce_min: null, flap_nonce_max: null, flap_events: 0 }, // flap_*: saved presets only
    tokens: {}, // "<chain>:<address>" → row
    revived: { rows: [], read_at: null },
  };
}

const keyOf = (chain, address) => `${chain}:${chain === "solana" ? address : address.toLowerCase()}`;

/** A new token row. Market fields are filled by the chain's refresh. */
function baseRow(cfg, chain, address, { name, symbol, created, platform }) {
  return {
    chain, address: chain === "solana" ? address : address.toLowerCase(), name: name || null, symbol: symbol || null,
    theme: themeOf(cfg, name, symbol), created, platform: platform || null,
    phase: created >= cfg.start ? "after" : "before",
    logos: [], graduated: null, liquidity: null, market_cap: null, price: null,
    volume_24h: null, volume_since_launch: null, last_trade: null,
    peak_mc: null, peak_at: null, peak_read_at: null, read_at: null,
  };
}

/** Market fields from a meme/list item. */
function solanaMarket(row, item, now) {
  const info = item.meme_info || {};
  row.logos = imageCandidates(item.logo_uri);
  row.platform = info.platform_name || info.source || row.platform;
  row.graduated = Boolean(info.graduated);
  row.liquidity = round(item.liquidity);
  row.market_cap = round(item.market_cap);
  row.price = finite(item.price);
  row.volume_24h = round(item.volume_24h_usd);
  row.volume_since_launch = round(volumeSinceLaunch({ created: row.created, now, volume7d: item.volume_7d_usd, volume30d: item.volume_30d_usd }));
  row.last_trade = finite(item.last_trade_unix_time);
  row.read_at = now;
  return row;
}

/**
 * Fold one creation-ordered Solana page into a census state. `boundary` holds the addresses
 * already counted at the cursor second, because min_creation_time is inclusive and returns them
 * again. Launches at or after `end` are left for the next slice. Returns { added, done }.
 */
export function absorbSolanaPage(cfg, state, tokens, items, now, end = Infinity) {
  return absorbListPage(cfg, state, tokens, items, now, end);
}
/** The same fold for either chain. `onLaunch(item, created)` sees every launch counted. */
export function absorbListPage(cfg, state, tokens, items, now, end = Infinity, { chain = "solana", onLaunch = null } = {}) {
  const seen = new Set(state.boundary);
  let added = 0;
  for (const item of items) {
    const created = finite(item?.meme_info?.creation_time);
    if (!item?.address || created === null || created < state.cursor || (created === state.cursor && seen.has(item.address))) continue;
    if (created >= end) return { added, done: true };
    added++;
    if (created > state.cursor) { state.cursor = created; state.boundary = []; seen.clear(); }
    state.boundary.push(item.address);
    seen.add(item.address);
    if (created >= cfg.start) state.launches_after++; else state.launches_before++;
    onLaunch?.(item, created);
    if (themeOf(cfg, item.name, item.symbol)) {
      const row = baseRow(cfg, chain, item.address, { name: item.name, symbol: item.symbol, created, platform: item.meme_info?.platform_name || item.meme_info?.source });
      // BNB Chain rows get their market numbers from refreshBscMarkets: the list has no market cap there
      if (chain === "solana") solanaMarket(row, item, now);
      else row.graduated = Boolean(item.meme_info?.graduated);
      tokens[keyOf(chain, item.address)] = row;
    }
  }
  return { added, done: false };
}

/** A saved registry (preset seed) when its start and baseline match the config, else an empty one. */
function loadSavedRegistry(cfg) {
  if (cfg.registryFile) {
    try {
      const saved = JSON.parse(fs.readFileSync(cfg.registryFile, "utf8"));
      const start = saved?.start_unix ?? saved?.hack_unix; // SAFU Watch registries call it hack_unix
      if (start === cfg.start && saved.baseline_unix === cfg.baselineStart && saved.tokens && saved.solana && saved.bsc) {
        saved.start_unix = start;
        delete saved.hack_unix;
        return saved;
      }
    } catch { /* missing or malformed: start from the baseline */ }
  }
  return emptyRegistry(cfg);
}

// Registries per config, per server instance; seeded from the preset's saved registry on cold start.
const registries = new Map();
function registryFor(cfg, seed) {
  if (seed) registries.set(cfg.key, seed);
  if (!registries.has(cfg.key)) {
    if (registries.size >= MAX_CONFIGS) registries.delete(registries.keys().next().value);
    registries.set(cfg.key, loadSavedRegistry(cfg));
  }
  return registries.get(cfg.key);
}

/* ── meme list census, either chain ── */
const memeList = (be, params, chain = "solana") =>
  be.get("/defi/v3/token/meme/list", chain, { offset: 0, limit: PAGE, ...params }).then((d) => ({ items: d?.items || [], hasNext: Boolean(d?.has_next) }));

export const walkSolana = (cfg, be, state, tokens, options) => walkList(cfg, be, state, tokens, options);
async function walkList(cfg, be, state, tokens, { end = Infinity, deadline = Infinity, now, chain = "solana", onLaunch = null }) {
  const stop = Math.min(end, cfg.end ?? Infinity);
  let pages = 0;
  let caughtUp = state.cursor >= stop;
  let reachedEnd = caughtUp;
  while (!reachedEnd && Date.now() < deadline) {
    const { items, hasNext } = await memeList(be, { min_creation_time: state.cursor, sort_by: "creation_time", sort_type: "asc" }, chain);
    pages++;
    const { added, done } = absorbListPage(cfg, state, tokens, items, now(), stop, { chain, onLaunch });
    if (done) { caughtUp = stop === cfg.end; reachedEnd = true; break; }
    if (!hasNext) { caughtUp = true; reachedEnd = true; break; }
    // a full page of one second's launches would stall the cursor; step past it
    if (!added) { state.cursor += 1; state.boundary = []; }
  }
  return { pages, caughtUp, reachedEnd };
}

/**
 * First run: split the window into time slices and walk them in parallel, then hand the last
 * slice's cursor to the registry so later builds continue from it.
 * Library build: the slices are kept in the registry (`solana.slices`) and each build advances them
 * until its deadline, so a new live input catches up over a few builds instead of one long walk.
 * The original ran this split only offline, with no deadline.
 */
export const bootstrapSolana = (cfg, be, reg, options) => bootstrapList(cfg, be, reg.solana, reg.tokens, options);
async function bootstrapList(cfg, be, state, tokens, { slices, now, deadline = Infinity, log = () => {}, chain = "solana", onLaunch = null }) {
  if (!state.slices) {
    const start = state.cursor;
    const end = Math.min(now(), cfg.end ?? Infinity);
    const step = Math.max(1, Math.ceil((end - start) / slices));
    state.slices = Array.from({ length: slices }, (_, i) => ({
      from: start + i * step, to: i === slices - 1 ? null : start + (i + 1) * step, // null = open end
      cursor: start + i * step, boundary: [], launches_before: 0, launches_after: 0, done: false,
    }));
  }
  let pages = 0;
  const open = state.slices.filter((sl) => !sl.done);
  const failures = [];
  await Promise.all(open.map(async (sl) => {
    const i = state.slices.indexOf(sl);
    // a failed page retries the slice from its own cursor, so nothing is counted twice
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await walkList(cfg, be, sl, tokens, { end: sl.to ?? Infinity, deadline, now, chain, onLaunch });
        pages += r.pages;
        sl.done = r.reachedEnd;
        sl.caughtUp = r.caughtUp;
        break;
      } catch (e) {
        if (attempt >= 4 || Date.now() >= deadline) {
          // this slice stops here for this build and resumes from its cursor on the next one
          failures.push(e);
          log(`${chain} slice ${i + 1}/${state.slices.length} paused at ${new Date(sl.cursor * 1000).toISOString()}: ${e.message}`);
          break;
        }
        log(`${chain} slice ${i + 1}/${state.slices.length} retrying from ${new Date(sl.cursor * 1000).toISOString()}: ${e.message}`);
      }
    }
    if (sl.done) log(`${chain} slice ${i + 1}/${state.slices.length}: ${sl.launches_before + sl.launches_after} launches`);
  }));
  // every open slice failed and none moved: report it (a bad key or plan must not look like progress)
  if (failures.length === open.length && pages === 0) throw failures[0];
  if (state.slices.every((sl) => sl.done)) {
    for (const sl of state.slices) {
      state.launches_before += sl.launches_before;
      state.launches_after += sl.launches_after;
    }
    const last = state.slices.at(-1);
    state.cursor = last.cursor;
    state.boundary = last.boundary;
    const caughtUp = Boolean(last.caughtUp);
    delete state.slices;
    return { pages, caughtUp };
  }
  return { pages, caughtUp: false };
}

/** One chain's launch counts, including slices that are still being walked. */
function launchesOf(state) {
  const sl = state.slices || [];
  return {
    before: state.launches_before + sl.reduce((n, x) => n + x.launches_before, 0),
    after: state.launches_after + sl.reduce((n, x) => n + x.launches_after, 0),
  };
}

/* ── BNB Chain census ── */
/** One walk step for a chain on Birdeye's meme list: sliced on the first run, then from the cursor. */
function walkChain(cfg, be, state, tokens, { slices, ...options }) {
  const { before, after } = launchesOf(state);
  return state.slices || (before + after === 0 && slices > 1)
    ? bootstrapList(cfg, be, state, tokens, { slices, ...options })
    : walkList(cfg, be, state, tokens, options);
}

async function censusBsc(cfg, be, reg, { slices, deadline, now, log }) {
  const b = reg.bsc;
  if (b.empty) { // the last read found nothing at all: read the whole window again
    delete b.empty;
    delete b.slices;
    b.cursor = cfg.baselineStart;
    b.boundary = [];
  }
  if (b.cursor === undefined) {
    // a saved preset was counted from launchpad events up to its fixed end: nothing left to read
    if (b.launches_before + b.launches_after > 0) return { pages: 0, caughtUp: true };
    b.cursor = cfg.baselineStart;
    b.boundary = [];
  }
  b.hours ??= {}; // unix hour -> [Flap launches, other launches]
  const onLaunch = (item, created) => {
    const source = item.meme_info?.source || "unknown";
    if (created >= cfg.start) b.platforms[source] = (b.platforms[source] || 0) + 1;
    const h = Math.floor(created / 3600);
    (b.hours[h] ??= [0, 0])[source === "flap" ? 0 : 1]++;
  };
  return walkChain(cfg, be, b, reg.tokens, { slices, deadline, now, log, chain: "bsc", onLaunch });
}

/**
 * Hours in which Birdeye listed four.meme launches but next to no Flap ones. Flap normally launches
 * several times more than four.meme, so these are gaps in the list, and the page names them.
 */
export function flapGapHours(hours = {}) {
  return Object.entries(hours).filter(([, [flap, other]]) => other >= 10 && flap < other * 0.2).length;
}

/* ── market refresh ── */
async function refreshSolanaMarkets(cfg, be, reg, now) {
  const lists = await Promise.all([
    memeList(be, { min_creation_time: cfg.start, sort_by: "volume_24h_usd", sort_type: "desc", offset: 0 }),
    memeList(be, { min_creation_time: cfg.start, sort_by: "volume_24h_usd", sort_type: "desc", offset: PAGE }),
    memeList(be, { min_creation_time: cfg.start, sort_by: "volume_24h_usd", sort_type: "desc", offset: 2 * PAGE }),
    memeList(be, { min_creation_time: cfg.start, sort_by: "last_trade_unix_time", sort_type: "desc", offset: 0 }),
    memeList(be, { min_creation_time: cfg.start, sort_by: "last_trade_unix_time", sort_type: "desc", offset: PAGE }),
  ]);
  let refreshed = 0;
  const t = now();
  for (const item of lists.flatMap((l) => l.items)) {
    const row = reg.tokens[keyOf("solana", item.address)];
    if (!row) continue;
    solanaMarket(row, item, t);
    refreshed++;
  }
  return refreshed;
}

async function refreshBscMarkets(be, reg, now, { quietEverySeconds = 1800, maxRows = MAX_BSC_REFRESH } = {}) {
  // active tokens every build; quiet ones (no 24h volume, under $1K liquidity, over a day old)
  // only when their last read is older than quietEverySeconds
  const t0 = now();
  const active = (r) => (r.volume_24h || 0) > 0 || (r.liquidity || 0) >= 1000 || t0 - r.created < DAY;
  const rows = Object.values(reg.tokens).filter((r) => r.chain === "bsc" && r.phase === "after" && (
    !r.read_at || active(r) || t0 - r.read_at >= quietEverySeconds))
    // at most maxRows per build, never-read and active rows first, then the oldest reads, so a
    // cold start on a large saved registry stays inside one serverless call
    .sort((a, b) => Number(Boolean(a.read_at)) - Number(Boolean(b.read_at)) || Number(active(b)) - Number(active(a)) || (a.read_at || 0) - (b.read_at || 0))
    .slice(0, maxRows);
  const batches = [];
  for (let i = 0; i < rows.length; i += 20) batches.push(rows.slice(i, i + 20));
  const t = now();
  await Promise.all(batches.map(async (batch) => {
    const list = batch.map((r) => r.address).join(",");
    const needMeta = batch.some((r) => !r.logos.length);
    const [market, trade, meta] = await Promise.all([
      be.get("/defi/v3/token/market-data/multiple", "bsc", { list_address: list }),
      be.get("/defi/v3/token/trade-data/multiple", "bsc", { list_address: list }),
      needMeta ? be.get("/defi/v3/token/meta-data/multiple", "bsc", { list_address: list }) : null,
    ]);
    for (const r of batch) {
      const find = (obj) => (obj ? obj[r.address] || obj[r.address.toLowerCase()] || Object.values(obj).find((v) => v?.address?.toLowerCase() === r.address) : null);
      const m = find(market);
      const d = find(trade);
      const md = find(meta);
      if (md) r.logos = imageCandidates(md.logo_uri);
      if (m) { r.liquidity = round(m.liquidity); r.market_cap = round(m.market_cap); r.price = finite(m.price); }
      if (d) r.volume_24h = round(d.volume_24h_usd);
      r.read_at = t;
    }
  }));
  return rows.length;
}

/**
 * Volume since launch and peak market cap from 15-minute candles. Peak is the highest 15-minute
 * close, so a one-trade wick on a thin pool does not set it. BSC volume since launch comes from
 * here because Birdeye's BSC market endpoints stop at 24h.
 */
async function readCandles(be, row, now, from = row.created) {
  const items = (await be.get("/defi/v3/ohlcv", row.chain, { address: row.address, type: "15m", currency: "usd", time_from: from, time_to: now })).items || [];
  return items;
}
function applyPeak(row, items, now) {
  const supply = row.price && row.market_cap ? row.market_cap / row.price : null;
  const best = items.reduce((b, i) => (finite(i.c) !== null && (!b || i.c > b.c) ? i : b), null);
  row.peak_mc = supply && best ? round(best.c * supply) : row.peak_mc;
  row.peak_at = best ? best.unix_time : row.peak_at;
  if (row.chain === "bsc") row.volume_since_launch = round(items.reduce((s, i) => s + (finite(i.v_usd) || 0), 0));
  row.peak_read_at = now;
}

async function refreshCandles(be, reg, now, { limit }) {
  const t = now();
  const after = Object.values(reg.tokens).filter((r) => r.phase === "after");
  // table candidates first: BSC tokens need candles for their volume at all, Solana only for the top rows
  const solTop = after.filter((r) => r.chain === "solana").sort((a, b) => (b.volume_since_launch ?? -1) - (a.volume_since_launch ?? -1)).slice(0, TABLE_ROWS);
  const bsc = after.filter((r) => r.chain === "bsc");
  const stale = [...bsc, ...solTop].filter((r) => r.price && (!r.peak_read_at || (r.last_trade || 0) > r.peak_read_at || ((r.volume_24h || 0) > 0 && t - r.peak_read_at > 1800)));
  stale.sort((a, b) => (a.peak_read_at || 0) - (b.peak_read_at || 0));
  const todo = stale.slice(0, limit);
  // one token Birdeye cannot chart must not fail the build; it keeps N/A until a later read works
  const read = await Promise.all(todo.map((r) => readCandles(be, r, t).then((items) => { applyPeak(r, items, t); return true; }, () => false)));
  return read.filter(Boolean).length;
}

/* ── older tokens that woke up ── */
async function findRevived(cfg, be, reg, now) {
  const t = now();
  const candidates = new Map();
  const searches = [];
  for (const chain of cfg.chains) {
    for (const keyword of cfg.searchKeywords) {
      searches.push(be.get("/defi/v3/search", chain, { chain, keyword, target: "token", sort_by: "volume_24h_usd", sort_type: "desc", offset: 0, limit: 20 }).catch(() => null).then((d) => {
        for (const g of d?.items || []) for (const x of g.result || []) {
          if (!themeOf(cfg, x.name, x.symbol) || (finite(x.liquidity) || 0) < 3000 || (finite(x.last_trade_unix_time) || 0) < cfg.start) continue;
          const key = keyOf(chain, x.address);
          if (reg.tokens[key]?.phase === "after") continue; // already a new token
          candidates.set(key, { chain, x });
        }
      }));
    }
  }
  await Promise.all(searches);
  const rows = [];
  await Promise.all([...candidates.values()].map(async ({ chain, x }) => {
    const info = await be.get("/defi/token_creation_info", chain, { address: x.address }).catch(() => null);
    const created = finite(info?.blockUnixTime);
    if (created === null || created >= cfg.start) return;
    const items = (await be.get("/defi/v3/ohlcv", chain, { address: x.address, type: "15m", currency: "usd", time_from: cfg.start - 3 * DAY, time_to: t }).catch(() => null))?.items || [];
    const price = finite(x.price);
    const mc = finite(x.market_cap);
    const supply = price && mc ? mc / price : null;
    const pre = items.filter((i) => i.unix_time < cfg.start).at(-1);
    const post = items.filter((i) => i.unix_time >= cfg.start);
    const best = post.reduce((b, i) => (!b || i.c > b.c ? i : b), null);
    const volume = post.reduce((s, i) => s + (finite(i.v_usd) || 0), 0);
    if (!supply || !best || volume < 10_000) return;
    rows.push({
      chain, address: x.address, name: x.name || null, symbol: x.symbol || null, theme: themeOf(cfg, x.name, x.symbol),
      logos: imageCandidates(x.logo_uri), created,
      mc_before: pre ? round(pre.c * supply) : null,
      peak_mc: round(best.c * supply), peak_at: best.unix_time,
      market_cap: round(mc), liquidity: round(x.liquidity), volume_since_start: round(volume),
    });
  }));
  rows.sort((a, b) => (b.peak_mc || 0) - (a.peak_mc || 0));
  reg.revived = { rows: rows.slice(0, REVIVED_ROWS), read_at: t, candidates: candidates.size };
}

/* ── snapshot ── */
// library: Birdeye calls spent on each registry in this server instance. A custom input's census has a
// hard cap (maxCalls, set by the route, never by the URL); a registry that reaches it stops calling Birdeye
// and serves what it has counted. Kept beside the registry, not in it, so saved registries stay unchanged.
const spent = new WeakMap(); // registry -> Birdeye calls
/** true when this instance holds a census for the config (started by a preset load or a POST). */
export function hasRegistry(cfg) {
  return registries.has(cfg.key);
}
/** Birdeye calls spent on the config's census in this instance. */
export function callsSpent(cfg) {
  const reg = registries.get(cfg.key);
  return reg ? spent.get(reg) || 0 : 0;
}
/** A new call budget for a census that reached its cap (the visitor pressed Count again). */
export function resetCalls(cfg) {
  const reg = registries.get(cfg.key);
  if (reg) spent.set(reg, 0);
}

/**
 * Continue the census for one config and return the page payload.
 * A chain whose source fails is reported in meta.chain_errors; the other chain still counts.
 */
export async function buildSnapshot(opts = {}) {
  const { cfg, seed = null, maxCalls = Infinity, refreshSeconds = 120, slices = 1 } = opts;
  const reg = registryFor(cfg, seed);
  const used = spent.get(reg) || 0;
  const cap = Number.isFinite(maxCalls) ? maxCalls : null;
  if (used >= maxCalls) {
    // the cap is reached: no Birdeye call, the page keeps what was counted
    const t = Math.floor(Date.now() / 1000);
    return { ...summarize(cfg, reg, t), meta: {
      generated_at: new Date().toISOString(), refresh_seconds: refreshSeconds, build_ms: 0, birdeye_calls: 0,
      caught_up: false, capped: true, calls_used: used, call_cap: cap, progress_pct: progress(cfg, reg, t),
      solana_counted_through: cfg.chains.includes("solana") ? new Date(reg.solana.cursor * 1000).toISOString() : null,
      chain_errors: {}, revived_read_at: reg.revived.read_at ? new Date(reg.revived.read_at * 1000).toISOString() : null,
    } };
  }
  const be = birdeye(opts.key, { concurrency: Math.max(4, slices) });
  try {
    const payload = await censusBuild({ ...opts, be });
    Object.assign(payload.meta, { capped: false, calls_used: used + be.calls(), call_cap: cap });
    return payload;
  } finally {
    spent.set(reg, (spent.get(reg) || 0) + be.calls());
  }
}

async function censusBuild({ cfg, key, be: client = null, refreshSeconds = 120, scanBudgetMs = 30_000, seed = null, slices = 1, candleLimit = 12, revivedEverySeconds = 1800, bscRefreshRows = MAX_BSC_REFRESH, log = () => {} } = {}) {
  const started = Date.now();
  const deadline = started + scanBudgetMs;
  const be = client || birdeye(key, { concurrency: Math.max(4, slices) });
  const reg = registryFor(cfg, seed);
  const now = () => Math.floor(Date.now() / 1000);
  const wants = (chain) => cfg.chains.includes(chain);

  // census, both chains at once
  // a registry with no Solana launches yet (first run, or a resumed one) gets the sliced bootstrap
  const idle = { pages: 0, caughtUp: true };
  const settled = await Promise.allSettled([
    !wants("solana") ? idle : walkChain(cfg, be, reg.solana, reg.tokens, { slices, now, deadline, log }),
    !wants("bsc") ? idle : censusBsc(cfg, be, reg, { slices, deadline, now, log }),
  ]);
  const chainErrors = {};
  const [sol, bsc] = settled.map((r, i) => {
    if (r.status === "fulfilled") return r.value;
    chainErrors[i === 0 ? "solana" : "bsc"] = r.reason?.message || "failed";
    return { pages: 0, caughtUp: false };
  });
  // Birdeye itself failing (key, plan, rate limit) is not a partial result: report it
  // except a rate limit, which is a pause: the next poll carries on from the same cursors
  const failed = settled.filter((r) => r.status === "rejected").map((r) => r.reason);
  if (failed.length === cfg.chains.length && failed.some((e) => e?.status !== 429)) throw failed.find((e) => e?.status !== 429);

  // Birdeye lists thousands of BNB Chain launches a day, so none at all over an hour or more is a feed that came
  // back empty, not a quiet window: the chain is reported as not read
  if (wants("bsc") && bsc.caughtUp && !chainErrors.bsc && reg.bsc.cursor !== undefined) {
    const { before, after } = launchesOf(reg.bsc);
    if (before + after === 0 && Math.min(now(), cfg.end ?? Infinity) - cfg.baselineStart >= 3600) {
      chainErrors.bsc = "Birdeye's meme list returned no BNB Chain launches for this window";
      reg.bsc.empty = true;
    }
  }

  // market numbers, then candles for volume since launch and peak
  const [solRefreshed, bscRefreshed] = await Promise.all([
    wants("solana") ? refreshSolanaMarkets(cfg, be, reg, now).catch(() => 0) : 0,
    wants("bsc") ? refreshBscMarkets(be, reg, now, { maxRows: bscRefreshRows }).catch(() => 0) : 0,
  ]);
  const candles = await refreshCandles(be, reg, now, { limit: candleLimit });
  // library build: the older-token search waits until the census has caught up, so a new input's
  // first builds spend their time on the census
  const censusDone = sol.caughtUp && (!wants("bsc") || bsc.caughtUp || chainErrors.bsc);
  if (censusDone && (!reg.revived.read_at || now() - reg.revived.read_at >= revivedEverySeconds)) {
    try { await findRevived(cfg, be, reg, now); } catch (e) { log(`older-token search failed, keeping the last list: ${e.message}`); }
  }

  const t = now();
  const solanaCursor = wants("solana") ? reg.solana.cursor : null;
  return { ...summarize(cfg, reg, t), meta: {
    generated_at: new Date().toISOString(),
    refresh_seconds: refreshSeconds,
    build_ms: Date.now() - started,
    birdeye_calls: be.calls(),
    settled_rate_rps: be.rate(),
    solana_pages: sol.pages,
    bsc_pages: bsc.pages,
    caught_up: sol.caughtUp && bsc.caughtUp,
    progress_pct: progress(cfg, reg, t),
    solana_counted_through: solanaCursor ? new Date(solanaCursor * 1000).toISOString() : null,
    bsc_source: !wants("bsc") ? null : reg.bsc.cursor === undefined ? "launchpad events (saved)" : "birdeye",
    bsc_flap_gap_hours: wants("bsc") ? flapGapHours(reg.bsc.hours) : 0,
    chain_errors: chainErrors,
    rows_refreshed: solRefreshed + bscRefreshed,
    candles_read: candles,
    revived_read_at: reg.revived.read_at ? new Date(reg.revived.read_at * 1000).toISOString() : null,
  } };
}

/** Share of the census window read so far: the chain that is furthest behind. */
function progress(cfg, reg, now) {
  const end = Math.min(now, cfg.end ?? now);
  const span = end - cfg.baselineStart;
  if (span <= 0) return 100;
  const pct = (st) => {
    if (st.cursor === undefined) return 100; // a saved preset: counted to its fixed end
    const covered = st.slices
      ? st.slices.reduce((n, sl) => n + (sl.done ? (sl.to ?? end) - sl.from : Math.max(0, sl.cursor - sl.from)), 0)
      : st.cursor - cfg.baselineStart;
    return Math.min(100, Math.max(0, Math.round((covered / span) * 100)));
  };
  return Math.min(...cfg.chains.map((c) => pct(reg[c])));
}

/** Page payload from the registry: totals, theme and chain splits, hourly series and the top rows. */
export function summarize(cfg, reg, now) {
  const windowEnd = Math.min(now, cfg.end ?? now);
  const all = Object.values(reg.tokens);
  const after = all.filter((r) => r.phase === "after");
  const before = all.filter((r) => r.phase === "before");
  const sum = (rows, f) => rows.reduce((s, r) => s + (finite(r[f]) || 0), 0);
  const daysAfter = Math.max((windowEnd - cfg.start) / DAY, 1 / 24);
  const perDay = (n, days) => (days > 0 ? round(n / days, 1) : null);
  const sol = launchesOf(reg.solana);
  const bnb = launchesOf(reg.bsc);
  const launchesAfter = sol.after + bnb.after;
  const launchesBefore = sol.before + bnb.before;

  const themes = cfg.themes.map((t) => {
    const a = after.filter((r) => r.theme === t.id);
    const b = before.filter((r) => r.theme === t.id);
    return {
      id: t.id, label: t.label,
      after: a.length, before: b.length,
      per_day_after: perDay(a.length, daysAfter), per_day_before: perDay(b.length, cfg.baselineDays),
      solana: a.filter((r) => r.chain === "solana").length, bsc: a.filter((r) => r.chain === "bsc").length,
    };
  });
  const chains = cfg.chains.map((c) => {
    const a = after.filter((r) => r.chain === c);
    const launches = c === "solana" ? sol.after : bnb.after;
    return {
      chain: c, themed: a.length, launches,
      share_pct: launches ? round((a.length / launches) * 100, 2) : null,
      volume_since_launch: Math.round(sum(a, "volume_since_launch")),
      unknown_volume: a.filter((r) => r.volume_since_launch === null).length,
    };
  });
  const platforms = {};
  for (const r of after) platforms[r.platform || "unknown"] = (platforms[r.platform || "unknown"] || 0) + 1;

  // themed deploys per hour, baseline through the end of the window
  const hours = Math.max(1, Math.ceil((windowEnd - cfg.baselineStart) / 3600));
  const hourly = Array.from({ length: hours }, (_, i) => ({ t: cfg.baselineStart + i * 3600, solana: 0, bsc: 0 }));
  for (const r of all) {
    const i = Math.floor((r.created - cfg.baselineStart) / 3600);
    if (i >= 0 && i < hours) hourly[i][r.chain]++;
  }

  const peakRow = after.filter((r) => finite(r.peak_mc) !== null).sort((a, b) => b.peak_mc - a.peak_mc)[0] || null;
  const rows = [...after]
    .sort((a, b) => (finite(b.volume_since_launch) ?? -1) - (finite(a.volume_since_launch) ?? -1) || (a.created || 0) - (b.created || 0))
    .slice(0, TABLE_ROWS)
    .map((r) => ({
      chain: r.chain, address: r.address, name: r.name, symbol: r.symbol, theme: r.theme, logos: r.logos, platform: r.platform,
      seconds_after_start: r.created - cfg.start, graduated: r.graduated, liquidity: r.liquidity, market_cap: r.market_cap,
      volume_24h: r.volume_24h, volume_since_launch: r.volume_since_launch, peak_mc: r.peak_mc, peak_at: r.peak_at, read_at: r.read_at,
    }));

  const rateBefore = cfg.baselineDays > 0 ? before.length / cfg.baselineDays : null;
  const rateAfter = after.length / daysAfter;
  return {
    config: {
      id: cfg.id, start_unix: cfg.start, end_unix: cfg.end, baseline_days: cfg.baselineDays, chains: cfg.chains, copy: cfg.copy,
      search_keywords: cfg.searchKeywords,
    },
    start_unix: cfg.start,
    baseline_unix: cfg.baselineStart,
    baseline_days: cfg.baselineDays,
    themes_rule: cfg.themes.map((t) => ({ id: t.id, label: t.label, words: t.words, pattern: t.re.source })),
    totals: {
      themed_after: after.length,
      themed_before: before.length,
      launches_after: launchesAfter,
      launches_before: launchesBefore,
      share_of_launches_pct: launchesAfter ? round((after.length / launchesAfter) * 100, 2) : null,
      first_hour: after.filter((r) => r.created - cfg.start < 3600).length,
      first_day: after.filter((r) => r.created - cfg.start < DAY).length,
      per_day_after: round(rateAfter, 1),
      per_day_before: rateBefore === null ? null : round(rateBefore, 1),
      lift: rateBefore ? round(rateAfter / rateBefore, 1) : null,
      over_10k: after.filter((r) => (r.liquidity || 0) >= 10_000).length,
      volume_since_launch: Math.round(sum(after, "volume_since_launch")),
      unknown_volume: after.filter((r) => r.volume_since_launch === null).length,
      graduated: after.filter((r) => r.graduated === true).length,
      peak: peakRow ? { chain: peakRow.chain, address: peakRow.address, symbol: peakRow.symbol, name: peakRow.name, peak_mc: peakRow.peak_mc, peak_at: peakRow.peak_at, market_cap: peakRow.market_cap, liquidity: peakRow.liquidity } : null,
      hours_since_start: round((windowEnd - cfg.start) / 3600, 1),
      platforms: Object.entries(platforms).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
    },
    themes,
    chains,
    hourly,
    completeness: {
      flap_events: reg.bsc.flap_events,
      flap_nonce_span: reg.bsc.flap_nonce_max === null ? 0 : reg.bsc.flap_nonce_max - reg.bsc.flap_nonce_min + 1,
      flap_complete: reg.bsc.flap_nonce_max !== null && reg.bsc.flap_events === reg.bsc.flap_nonce_max - reg.bsc.flap_nonce_min + 1,
    },
    revived: reg.revived.rows || [],
    revived_read_at: reg.revived.read_at,
    rows,
  };
}

/** The registry for a config, as saved for cold starts (scripts/build-registry.mjs). */
export function currentRegistry(cfg) {
  return registries.get(cfg.key) || null;
}
