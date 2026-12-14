// Alert feed engine: trending tokens in a market-cap range -> 15m candles -> phase per hour -> alerts.
// Same pipeline as the original dashboard (an earlier Birdeye Data tool). The phase rules,
// odds, windows and reads all come from the phase-tags library in lib/phase-tags; nothing is copied here.
import { CODES, PHASES, labelToken } from "../../lib/phase-tags/js/phase_tags.mjs";
import { HISTORY_DAYS, LP_WINDOW_SECONDS, TESTED_AGE_DAYS, loadStats } from "../../lib/phase-tags/js/live.mjs";
import { client } from "./birdeye.mjs";
import { shortUsd } from "./inputs.mjs";

export { CODES, PHASES };
export const TRENDING_LIMIT = 50;   // per list (1h and 24h)
export const GROUP_SPLIT = 15e6;    // market-cap groups on the board: under $15M, $15M and up
const CACHE_MAX = 3000;             // tokens kept in the warm-instance caches

const sig = (v) => (v ? Number(v.toPrecision(4)) : 0);
// Logos served from a secondary data provider's CDN are dropped (the page shows initials instead).
export const cleanLogo = (u) => (typeof u === "string" && /^https?:\/\//.test(u) && !/gmgn/i.test(u) ? u : null);

/* ── warm-instance caches, per chain and address ── */
const created = new Map();     // chain:address -> unix seconds
const candleCache = new Map(); // chain:address -> [[ts,o,h,l,c,v]]
const remember = (map, key, value) => {
  if (map.size >= CACHE_MAX) map.delete(map.keys().next().value);
  map.set(key, value);
};

async function readCandles(be, address, from, now) {
  const key = `${be.chain}:${address}`;
  const have = candleCache.get(key);
  const start = have?.length && have[0][0] <= from + 900 ? have[have.length - 1][0] : from;
  const fresh = await be.candles15m(address, start, now);
  let merged = have?.length && start !== from ? [...have.filter((c) => c[0] < start), ...fresh] : fresh;
  merged = merged.filter((c) => c[0] >= from);
  remember(candleCache, key, merged);
  return merged;
}

/**
 * One board card from labelToken()'s output. Used by both views.
 * @param {object} t token facts: address, symbol, name, logo, ranks, created, liquidity, change1h, change24h
 * @param {object} L labelToken() output
 * @param {object} o { from, tested, now, hours }
 * @returns {{ card: object, alerts: object[] }} alerts are the phase changes inside the last `hours`
 */
export function tokenCard(t, L, { from, tested, now, hours }) {
  const r = L.now, lab = L.hours;
  const card = {
    address: t.address, symbol: t.symbol ?? null, name: t.name ?? null, logo: cleanLogo(t.logo), ranks: t.ranks || {}, created: t.created ?? null,
    group: r.mc < GROUP_SPLIT ? "small" : "mid", historyFrom: from, historyCapped: t.created ? from > t.created : false, hours: lab.length,
    mc: r.mc, liquidity: t.liquidity ?? r.lp?.liqNow ?? null, v24: r.v24,
    change1h: t.change1h ?? (r.r1 !== null ? r.r1 * 100 : null), change24h: t.change24h ?? (r.r24 !== null ? r.r24 * 100 : null),
    phase: r.phase, wave: r.wave, flags: r.flags, leg: r.leg, reason: r.reason,
    legPeakMc: r.legPeakMc, legLowMc: r.legLowMc, athMc: r.athMc, ddAth: r.ddAth, fromPeak: 1 - r.mc / r.legPeakMc,
    turnover: r.mc ? r.v24 / r.mc : null, lp: r.lp, tested, odds: r.odds, priority: r.risk, since: r.since,
    series: { t0: lab[0].t, mc: lab.map((x) => sig(x.mc)), ph: lab.map((x) => CODES.indexOf(x.phase)), wave: lab.map((x) => x.wave) },
  };
  const alerts = L.alerts.filter((a) => a.t - 3600 >= now - hours * 3600).map((a) => ({
    t: a.t, address: t.address, symbol: t.symbol ?? null, logo: card.logo, from: a.from, to: a.to, wave: a.wave, mc: a.mc, tested,
    flags: a.flags, reason: a.reason, odds: a.odds, priority: a.risk,
  }));
  return { card, alerts };
}

const PRIO = { high: 0, watch: 1, info: 2 };
export const byNewest = (a, b) => b.t - a.t || PRIO[a.priority] - PRIO[b.priority];

/**
 * Build the alert feed for one set of inputs.
 * @param {{ chain: string, minMcap: number, maxMcap: number, minLiquidity: number, hours: number }} inputs
 */
export async function buildFeed(inputs, { now = Math.floor(Date.now() / 1000), log = () => {} } = {}) {
  const t0 = Date.now();
  const { chain, minMcap, maxMcap, minLiquidity, hours } = inputs;
  const be = client(chain);
  const stats = loadStats();
  const lists = {};
  for (const interval of ["1h", "24h"]) lists[interval] = await be.trending(interval, TRENDING_LIMIT);
  const byAddr = new Map();
  for (const [interval, rows] of Object.entries(lists)) {
    for (const r of rows) {
      const cur = byAddr.get(r.address) || { address: r.address, symbol: r.symbol, name: r.name, logo: r.logoURI, ranks: {} };
      cur.ranks[interval] = r.rank;
      cur.mcap = r.marketcap ?? cur.mcap;
      cur.price = r.price ?? cur.price;
      cur.liquidity = r.liquidity ?? cur.liquidity;
      if (interval === "1h") cur.change1h = r.price1hChangePercent;
      if (interval === "24h") cur.change24h = r.price24hChangePercent;
      byAddr.set(r.address, cur);
    }
  }
  const skipped = [];
  const candidates = [];
  for (const t of byAddr.values()) {
    if (!(t.mcap > 0) || !(t.price > 0)) skipped.push({ ...t, why: "no market cap" });
    else if (t.mcap > maxMcap) skipped.push({ ...t, why: `over ${shortUsd(maxMcap)} market cap` });
    else if (t.mcap < minMcap) skipped.push({ ...t, why: `under ${shortUsd(minMcap)} market cap` });
    else if (!(t.liquidity >= minLiquidity)) skipped.push({ ...t, why: `under ${shortUsd(minLiquidity)} liquidity` });
    else candidates.push(t);
  }
  log(`trending: ${byAddr.size} tokens, ${candidates.length} in range`);
  await Promise.all(candidates.filter((t) => !created.has(`${chain}:${t.address}`)).map(async (t) => {
    try {
      const c = await be.creationTime(t.address);
      if (c) remember(created, `${chain}:${t.address}`, c);
    } catch (error) {
      if (error.status === 503) throw error;
      /* counted as unknown age below */
    }
  }));
  const inScope = [];
  for (const t of candidates) {
    t.created = created.get(`${chain}:${t.address}`) ?? null;
    if (!t.created) skipped.push({ ...t, why: "creation time unknown" });
    else inScope.push(t);
  }
  const tokens = [];
  const alerts = [];
  const failed = [];
  await Promise.all(inScope.map(async (t) => {
    const from = Math.max(t.created, now - HISTORY_DAYS * 86400);
    let candles, liq;
    try {
      [candles, liq] = await Promise.all([
        readCandles(be, t.address, from, now),
        be.liquidityHistory(t.address, now - LP_WINDOW_SECONDS, now).catch(() => null),
      ]);
    } catch (error) {
      failed.push(error);
      skipped.push({ ...t, why: "candles could not be read" });
      return;
    }
    const tested = now - t.created <= TESTED_AGE_DAYS * 86400;
    // Older tokens still get a label from their last 30 days, but no backtest odds: the sample
    // was launchpad tokens up to 90 days old, and their 'deep' flag would only see 30 days.
    const L = labelToken({ candles, supply: t.mcap / t.price, startTs: from, stats, now, tested, capped: from > t.created, liquidity: liq });
    if (!L) { skipped.push({ ...t, why: "under 3 hours of trades" }); return; }
    const out = tokenCard(t, L, { from, tested, now, hours });
    tokens.push(out.card);
    alerts.push(...out.alerts);
  }));
  // Every candle read failed (rate limit, rejected key...): report it instead of an empty board.
  if (inScope.length && failed.length === inScope.length) throw failed[0];
  const rank = (t) => Math.min(t.ranks["1h"] ?? 999, t.ranks["24h"] ?? 999);
  tokens.sort((a, b) => PRIO[a.priority] - PRIO[b.priority] || rank(a) - rank(b));
  alerts.sort(byNewest);
  log(`labelled ${tokens.length}, ${alerts.length} phase changes, ${be.calls()} calls`);
  return {
    view: "feed",
    tokens, alerts,
    skipped: skipped.map(({ address, symbol, name, logo, mcap, created: c, why, ranks }) => ({ address, symbol, name, logo: cleanLogo(logo), mcap, created: c ?? null, why, ranks })),
    phases: PHASES, codes: CODES, stats,
    inputs: { chain, min_mcap: minMcap, max_mcap: maxMcap, min_liquidity: minLiquidity, hours },
    limits: { trending_limit: TRENDING_LIMIT, history_days: HISTORY_DAYS, tested_age_days: TESTED_AGE_DAYS, group_split: GROUP_SPLIT },
    meta: { built_at: now, build_ms: Date.now() - t0, birdeye_calls: be.calls(), trending: byAddr.size },
  };
}
