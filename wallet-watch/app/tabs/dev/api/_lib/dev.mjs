// Dev Wallet engine: every token a Solana wallet created (pump.fun's list) and how each one ended.
// From superman-birdeye-dashboard (fetch_superman_birdeye.py): the creation ledger from pump.fun's public API,
// graduated count, ticker reuse, and the "survivors": the top tokens by pump.fun market cap re-checked live on
// Birdeye, kept when they still have a market. Here the live check is Birdeye /defi/v3/token/market-data/multiple
// (20 tokens a call) instead of one /defi/token_overview per token, and "still trading" means liquidity at or
// above a threshold (the source's created_tokens.json used $1,000).
import { birdeye, BirdeyeError } from "./birdeye.mjs";
import { createdTokens } from "./providers/pumpfun.mjs";

const BATCH = 20; // market-data/multiple takes up to 20 addresses
const CONCURRENCY = 2;
const TOP_TICKERS = 12;
const LAUNCHPADS = { pump: "pump.fun", meteora_dbc: "Meteora DBC", raydium_launchpad: "Raydium LaunchLab", non_launchpad: "No launchpad" };

export class ProviderError extends Error {
  constructor(message) {
    super(message);
    this.name = "ProviderError";
    this.status = 502;
  }
}

export function finite(value) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
const seconds = (ms) => (finite(ms) ? Math.floor(Number(ms) / 1000) : null);

/** One pump.fun coin → the fields this tab uses. */
export function slimCoin(c) {
  const program = c.program || null;
  const launch = program === "non_launchpad" || c.initialized === false ? "none" : c.complete ? "graduated" : "curve";
  return {
    mint: c.mint,
    symbol: c.symbol || null,
    name: c.name || null,
    logo: c.image_uri || null,
    creator: c.creator || null,
    program,
    launchpad: LAUNCHPADS[program] || program,
    created: seconds(c.created_timestamp),
    launch,
    pump_mcap_usd: finite(c.usd_market_cap ?? c.market_cap_usd),
    last_trade: seconds(c.last_trade_timestamp),
  };
}

/** Add Birdeye's live market to a row and say how it ended. */
export function classify(row, market, minLiquidity) {
  if (market === undefined) return { ...row, checked: false, liquidity: null, mcap: null, price: null, outcome: "unchecked" };
  const liquidity = finite(market?.liquidity);
  const mcap = finite(market?.market_cap ?? market?.marketcap ?? market?.mc);
  return { ...row, checked: true, liquidity, mcap, price: finite(market?.price), outcome: (liquidity ?? 0) >= minLiquidity ? "trading" : "faded" };
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }));
  return out;
}

/** Live market for the addresses: Map(address → row or null). Throws only for a missing or rejected key. */
async function marketData(addresses) {
  const chunks = [];
  for (let i = 0; i < addresses.length; i += BATCH) chunks.push(addresses.slice(i, i + BATCH));
  const map = new Map();
  let failed = 0;
  await mapLimit(chunks, CONCURRENCY, async (chunk) => {
    try {
      const data = await birdeye("/defi/v3/token/market-data/multiple", { list_address: chunk.join(",") }, { chain: "solana" });
      for (const a of chunk) map.set(a, data?.[a] ?? null);
    } catch (error) {
      if (error instanceof BirdeyeError && (error.status === 503 || /API key/.test(error.message))) throw error;
      failed += chunk.length;
    }
  });
  return { map, failed };
}

export function summarize(rows, { total, minLiquidity, checked }) {
  const listed = rows.length;
  const launched = rows.filter((r) => r.launch !== "none");
  const graduated = rows.filter((r) => r.launch === "graduated").length;
  const dates = rows.map((r) => r.created).filter(Boolean).sort((a, b) => a - b);
  const spanDays = dates.length > 1 ? Math.max(1, Math.round((dates.at(-1) - dates[0]) / 86_400)) : dates.length ? 1 : null;
  const trading = rows.filter((r) => r.outcome === "trading").sort((a, b) => (b.mcap ?? 0) - (a.mcap ?? 0));
  const launchpads = {};
  for (const r of rows) launchpads[r.launchpad || "Unknown"] = (launchpads[r.launchpad || "Unknown"] || 0) + 1;
  const tick = {};
  for (const r of rows) if (r.symbol) { const k = r.symbol.trim().toUpperCase(); tick[k] = (tick[k] || 0) + 1; }
  const pumpCaps = launched.map((r) => r.pump_mcap_usd).filter((v) => v !== null);
  return {
    total,
    listed,
    unlisted: Math.max(0, total - listed),
    unlisted_below_usd: total > listed && pumpCaps.length ? Math.round(Math.min(...pumpCaps)) : null,
    first_created: dates[0] ?? null,
    last_created: dates.at(-1) ?? null,
    span_days: spanDays,
    per_day: spanDays ? Math.round((total / spanDays) * 10) / 10 : null, // every created token over the listed date span (the oldest may be unlisted)
    launchpads,
    graduated,
    graduated_pct: launched.length ? Math.round((graduated / launched.length) * 1000) / 10 : null,
    checked,
    trading: trading.length,
    faded: rows.filter((r) => r.outcome === "faded").length,
    min_liquidity: minLiquidity,
    survivors_mcap: Math.round(trading.reduce((s, r) => s + (r.mcap ?? 0), 0)),
    biggest: trading[0] ? { mint: trading[0].mint, symbol: trading[0].symbol, mcap: trading[0].mcap, liquidity: trading[0].liquidity } : null,
    tickers: Object.entries(tick).filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, TOP_TICKERS).map(([symbol, count]) => ({ symbol, count })),
  };
}

const ORDER = { trading: 0, faded: 1, unchecked: 2 };

export async function devWallet({ wallet, check, minLiquidity }) {
  const list = await createdTokens(wallet);
  if (!list) throw new ProviderError("pump.fun's public API did not return this wallet's created tokens (it may be down, rate-limiting, or blocking this server). The created-token list comes only from pump.fun, so this tab cannot show it right now. Try again in a minute.");
  const all = list.tokens.map(slimCoin);
  const rows = all.filter((r) => !r.creator || r.creator === wallet);
  const byPumpCap = [...rows].sort((a, b) => (b.pump_mcap_usd ?? -1) - (a.pump_mcap_usd ?? -1));
  const toCheck = byPumpCap.slice(0, check).map((r) => r.mint);
  const { map, failed } = toCheck.length ? await marketData(toCheck) : { map: new Map(), failed: 0 };
  const classified = rows
    .map((r) => classify(r, map.has(r.mint) ? map.get(r.mint) : undefined, minLiquidity))
    .sort((a, b) => ORDER[a.outcome] - ORDER[b.outcome] || (a.outcome === "trading" ? (b.mcap ?? 0) - (a.mcap ?? 0) : (b.pump_mcap_usd ?? -1) - (a.pump_mcap_usd ?? -1)));
  return {
    wallet,
    inputs: { check, min_liquidity: minLiquidity },
    summary: summarize(classified, { total: list.total, minLiquidity, checked: map.size }),
    tokens: classified,
    meta: {
      pumpfun_pages_failed: list.pages_failed,
      creator_mismatch: all.length - rows.length,
      check_failed: failed,
      birdeye_calls: Math.ceil(toCheck.length / BATCH),
    },
  };
}
