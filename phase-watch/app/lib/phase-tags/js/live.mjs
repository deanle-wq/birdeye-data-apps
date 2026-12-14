// Tag a token live: read what labelToken() needs from Birdeye, then label it.
// Same reads and windows as the package's example_live.mjs. Mirrors python/live.py.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { labelToken } from "./phase_tags.mjs";
import { BirdeyeError, candles15m, creationInfo, liquidityHistory, marketData } from "./birdeye.mjs";
import { DEFAULTS, parseAddress, parseChain } from "./inputs.mjs";

export const HISTORY_DAYS = 30;          // candles read per token; also the fallback age when creation time is unknown
export const TESTED_AGE_DAYS = 90;       // the rules were backtested on tokens up to 90 days old
export const LP_WINDOW_SECONDS = 3900;   // ~65 minutes of liquidity points for the LP check

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
let stats = null;
export function loadStats() {
  stats ??= JSON.parse(fs.readFileSync(path.join(ROOT, "phase_stats.json"), "utf8"));
  return stats;
}

/**
 * Tag one token from live Birdeye data. Four reads: market data, creation info, 15m candles, liquidity.
 * @param {string} address token address
 * @param {object} [o]
 * @param {string} [o.chain] Birdeye chain (default "solana")
 * @param {number} [o.now] unix seconds (default: now)
 * @returns {Promise<{address, chain, created, createdKnown, startTs, supply, candles, tested, capped, result}>}
 *          `result` is labelToken()'s output ({ now, hours, alerts }).
 * @throws InputError for a bad address or chain, BirdeyeError for API errors or a token Birdeye cannot price,
 *         Error with status 422 when there are under 3 hours of trades.
 */
export async function tagToken(address, { chain = DEFAULTS.chain, now = Math.floor(Date.now() / 1000) } = {}) {
  chain = parseChain(chain);
  address = parseAddress(address, chain);
  const market = await marketData(address, chain);
  if (!(market?.price > 0) || !(market?.market_cap > 0)) {
    throw new BirdeyeError(`Birdeye has no price or market cap for this token on ${chain}.`, 404);
  }
  const supply = market.market_cap / market.price;
  // Unknown creation time (or no creation info on this chain): treat the token as 30 days old, as the package does.
  const info = await creationInfo(address, chain).catch((error) => { if (error.status === 429 || error.status === 503) throw error; return null; });
  const created = info?.blockUnixTime || now - HISTORY_DAYS * 86400;
  const startTs = Math.max(created, now - HISTORY_DAYS * 86400);
  const candles = await candles15m(address, chain, startTs, now);
  if (!candles.length) throw Object.assign(new Error(`No trades on ${chain} in the last ${HISTORY_DAYS} days.`), { status: 422 });
  // The LP check is optional: without liquidity points it reads N/A.
  const liquidity = await liquidityHistory(address, chain, now - LP_WINDOW_SECONDS, now).catch((error) => { if (error.status === 429 || error.status === 503) throw error; return null; });
  const tested = now - created <= TESTED_AGE_DAYS * 86400;
  const capped = startTs > created;
  const result = labelToken({ candles, supply, startTs, stats: loadStats(), now, tested, capped, liquidity });
  if (!result) throw Object.assign(new Error("Not enough trading history (under 3 hours)."), { status: 422 });
  return { address, chain, created, createdKnown: Boolean(info?.blockUnixTime), startTs, supply, candles: candles.length, tested, capped, result };
}
