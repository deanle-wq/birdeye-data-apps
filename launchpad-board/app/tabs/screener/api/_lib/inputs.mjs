// Server-side validation of the screener inputs. The browser twin is ../../inputs.js.
// Every threshold of the source's quality gates and market-cap tiers is an input here.

export const CHAINS = ["solana", "base", "ethereum", "bsc", "arbitrum", "optimism", "polygon", "avalanche", "zksync", "monad"];
export const UNIVERSES = ["birdeye", "otc"]; // birdeye = /defi/v3/token/list; otc = providers/otc.mjs
export const SORTS = ["volume_24h_usd", "market_cap", "recent_listing_time"];

// name: [min, max, default] (source values from otc.mjs qualityModel/tierFor/RANK_SIZE)
export const NUMBERS = {
  pages: [1, 5, 3],
  floor: [0, 1e12, 5_000],
  mid: [1, 1e12, 100_000],
  large: [1, 1e12, 1_000_000],
  min_holders: [0, 1e7, 50],
  min_traders: [0, 1e7, 25],
  trade_hours: [1, 720, 24],
  max_holders: [1, 1e9, 100_000],
  fresh_hours: [0, 720, 24],
  fresh_min_holders: [0, 1e7, 25],
  fresh_min_traders: [0, 1e7, 15],
  fresh_trade_hours: [1, 720, 1],
  top: [1, 50, 12],
};

export class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = "InputError";
    this.status = 400;
  }
}

const cut = (v, n = 20) => String(v).slice(0, n);

function number(query, name) {
  const [min, max, fallback] = NUMBERS[name];
  const raw = query[name];
  if (raw === undefined || raw === null || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) throw new InputError(`${name} must be a number from ${min.toLocaleString("en-US")} to ${max.toLocaleString("en-US")}.`);
  return n;
}

export function screen(query = {}) {
  const chain = String(query.chain || "solana").trim().toLowerCase();
  if (!CHAINS.includes(chain)) throw new InputError(`"${cut(chain)}" is not a supported chain. Use one of: ${CHAINS.join(", ")}.`);
  const universe = String(query.universe || "birdeye").trim().toLowerCase();
  if (!UNIVERSES.includes(universe)) throw new InputError(`"${cut(universe)}" is not a universe. Use birdeye (Birdeye's token list) or otc (OTC's public coin list).`);
  if (universe === "otc" && chain !== "solana") throw new InputError("The OTC coin list is a Solana launchpad: use chain=solana.");
  const sort = String(query.sort || SORTS[0]).trim();
  if (!SORTS.includes(sort)) throw new InputError(`"${cut(sort, 30)}" is not a sort. Use one of: ${SORTS.join(", ")}.`);
  const out = { chain, universe, sort };
  for (const name of Object.keys(NUMBERS)) out[name] = number(query, name);
  if (!(out.floor < out.mid && out.mid < out.large)) throw new InputError("Tier bounds must rise: floor < mid < large.");
  out.pages = Math.round(out.pages);
  out.top = Math.round(out.top);
  return out;
}

export const key = (s) => JSON.stringify(s);
