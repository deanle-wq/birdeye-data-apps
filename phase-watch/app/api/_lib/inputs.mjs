// Server-side input validation for both views. The browser twin is ../../inputs.js.
// Chain, address and alert-window rules come from the phase-tags library (lib/phase-tags/js/inputs.mjs).
//
// Tag a token   tokens         token addresses, comma or space separated (1 to MAX_TOKENS = 10)
//               chain          Birdeye chain (x-chain header)
//               hours          phase changes shown, counted back from now (1 to 720)
// Alert feed    chain          chain of the trending lists and every read
//               min_mcap       lowest market cap kept, USD ("100000", "100K", "$1.5M")
//               max_mcap       highest market cap kept, USD
//               min_liquidity  lowest liquidity kept, USD
//               hours          as above
import { CHAINS as CHAIN_FAMILIES, DEFAULTS as LIB_DEFAULTS, InputError, MAX_ALERT_HOURS, parseAlertHours, parseChain, resolveInputs } from "../../lib/phase-tags/js/inputs.mjs";

export { InputError };

// Request caps. The library takes 25 tokens; the app tags at most 10 per request (40 Birdeye reads),
// and a page load (GET) tags at most 3 that are not in memory yet; more need the form (POST, heavy limit).
export const MAX_TOKENS = 10;
export const TAG_FRESH_PER_GET = 3;

// The phase rules and odds were backtested on Solana pump.fun tokens only; other chains get the same rules, untested.
export const CHAINS = Object.keys(CHAIN_FAMILIES);
export const DEFAULTS = { chain: LIB_DEFAULTS.chain, hours: LIB_DEFAULTS.alertHours, min_mcap: 100e3, max_mcap: 50e6, min_liquidity: 10e3 };
export const MAX_HOURS = MAX_ALERT_HOURS;
export const MAX_USD = 1e13;

const blank = (v) => v === undefined || v === null || String(v).trim() === "";
const shown = (v) => (String(v).length > 40 ? `${String(v).slice(0, 37)}...` : String(v));
const SUFFIX = { k: 1e3, m: 1e6, b: 1e9 };

/** "100000", "100K", "$1.5m", "2,500,000" -> number of USD. Empty -> fallback. */
export function usdAmount(value, name, fallback) {
  if (blank(value)) return fallback;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0 || value > MAX_USD) throw new InputError(`${name} must be a dollar amount from 0 to $10T.`);
    return value;
  }
  const text = String(value).trim().replace(/^\$/, "").replace(/[,_]/g, "");
  const match = text.match(/^(\d+(?:\.\d+)?|\.\d+)\s*([kmbKMB])?$/);
  if (!match) throw new InputError(`${name} "${shown(value)}" is not a dollar amount. Use a number such as 100000, 100K or 1.5M.`);
  const amount = Number(match[1]) * (match[2] ? SUFFIX[match[2].toLowerCase()] : 1);
  if (!Number.isFinite(amount) || amount > MAX_USD) throw new InputError(`${name} must be a dollar amount from 0 to $10T.`);
  return amount;
}

export const chain = (value) => parseChain(blank(value) ? DEFAULTS.chain : value);
export const hours = (value) => parseAlertHours(blank(value) ? DEFAULTS.hours : String(value).trim());

/**
 * Feed filters are kept to 2 significant figures (123,456 -> 120,000; 1.5M stays 1.5M), so a filter that
 * differs by a dollar is the same feed and the same cache entry instead of a new ~185-call build.
 */
export const bucketUsd = (v) => (v > 0 ? Number(v.toPrecision(2)) : 0);

const short = (v) => (v >= 1e9 ? `$${+(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${+(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${+(v / 1e3).toFixed(1)}K` : `$${v}`);
export { short as shortUsd };

/**
 * Alert feed inputs from a query object. Every check runs before any Birdeye call.
 * @returns {{ chain: string, minMcap: number, maxMcap: number, minLiquidity: number, hours: number }}
 */
export function feedInputs(query = {}) {
  const out = {
    chain: chain(query.chain),
    minMcap: bucketUsd(usdAmount(query.min_mcap, "Minimum market cap", DEFAULTS.min_mcap)),
    maxMcap: bucketUsd(usdAmount(query.max_mcap, "Maximum market cap", DEFAULTS.max_mcap)),
    minLiquidity: bucketUsd(usdAmount(query.min_liquidity, "Minimum liquidity", DEFAULTS.min_liquidity)),
    hours: hours(query.hours),
  };
  if (!(out.maxMcap > out.minMcap)) {
    throw new InputError(`The market-cap range is empty: the minimum (${short(out.minMcap)}) must be below the maximum (${short(out.maxMcap)}), after rounding both to 2 significant figures.`);
  }
  return out;
}

/**
 * Tag-a-token inputs from a query object, validated by the library's rules (address format per chain
 * family, duplicates dropped) and the app's cap of MAX_TOKENS. Every check runs before any Birdeye call.
 * @returns {{ chain: string, hours: number, tokens: string[] }}
 */
export function tagInputs(query = {}) {
  const addresses = String(query.tokens ?? "").split(/[\s,]+/).filter(Boolean);
  if (!addresses.length) throw new InputError("Enter at least one token address.");
  if (addresses.length > MAX_TOKENS) throw new InputError(`Too many tokens (${addresses.length}). Tag at most ${MAX_TOKENS} per run.`);
  const r = resolveInputs({ addresses, chain: blank(query.chain) ? undefined : query.chain, alertHours: blank(query.hours) ? undefined : String(query.hours).trim() });
  return { chain: r.chain, hours: r.alertHours, tokens: r.tokens.map((t) => t.address) };
}

/** Cache key for one set of feed inputs. The alert window is not part of it: a build keeps every phase
 * change of its 30 days and each answer cuts them to the hours asked for. */
export const cacheKey = (i) => [i.chain, i.minMcap, i.maxMcap, i.minLiquidity].join("|");

/** The default preset's feed (presets/trending-default.json): a page load (GET) may build it. */
export const PRESET_FEED_KEY = cacheKey({ chain: DEFAULTS.chain, minMcap: DEFAULTS.min_mcap, maxMcap: DEFAULTS.max_mcap, minLiquidity: DEFAULTS.min_liquidity });
