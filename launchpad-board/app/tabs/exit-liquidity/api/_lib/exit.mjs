// Exit-liquidity calculation, ported from the source's fetch_b20_base.py (slim_market and the
// exit-liquidity block of build_details_and_pools):
//   1. Birdeye's /defi/v3/token/exit-liquidity value, when it is a number;
//   2. otherwise the pool estimate: the quality-asset side of the token's pools (ETH, USDC, stables…),
//      capped at the token's total liquidity ("exit liquidity can't exceed total pool liquidity").

export const POOL_MARKET_LIMIT = 20; // source POOL_MARKET_LIMIT: pools read per token

export const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

function sameAddress(a, b) {
  if (!a || !b) return false;
  return a === b || (a.startsWith("0x") && a.toLowerCase() === b.toLowerCase());
}

/**
 * One Birdeye market row → the pair asset and its side's USD liquidity.
 * The source read the base side as the pair asset, which is right for B20 pools on Base (the token
 * is the quote side). On other chains the token is often the base side, so the side is picked by
 * address; if neither side matches, the base side is used, as in the source.
 */
export function slimMarket(m, token) {
  const base = m.base && typeof m.base === "object" ? m.base : { symbol: m.base };
  const quote = m.quote && typeof m.quote === "object" ? m.quote : { symbol: m.quote };
  const tokenIsBase = sameAddress(base.address, token);
  const other = tokenIsBase ? quote : base;
  return {
    address: m.address,
    name: m.name,
    counter: other.symbol ?? null,
    counter_liquidity: (tokenIsBase ? m.quoteLiquidity : m.baseLiquidity) ?? null,
    base_liquidity: m.baseLiquidity ?? null,
    quote_liquidity: m.quoteLiquidity ?? null,
    liquidity: m.liquidity ?? null,
  };
}

/** Pool estimate for one token (source exit_computed). */
export function poolEstimate(markets, assets) {
  const quality = new Set(assets.map((a) => a.toUpperCase()));
  const pools = markets.map((m) => ({ ...m, counted: quality.has(String(m.counter || "").toUpperCase()) }));
  const computed = pools.filter((p) => p.counted).reduce((s, p) => s + num(p.counter_liquidity), 0);
  // Birdeye reports per-side pool liquidity on EVM chains; on Solana both sides come back as 0.
  const sidesReported = markets.some((m) => num(m.base_liquidity) + num(m.quote_liquidity) > 0);
  pools.sort((a, b) => Number(b.counted) - Number(a.counted) || num(b.counter_liquidity) - num(a.counter_liquidity));
  return { computed, sidesReported, pools };
}

/** Pick the value (source exit_map). Adds "unavailable" and "no_pools" so a missing number is not shown as $0. */
export function exitValue({ birdeye, computed, tokenLiquidity, poolsRead, sidesReported }) {
  if (typeof birdeye === "number" && Number.isFinite(birdeye)) return { value: birdeye, source: "birdeye" };
  if (!poolsRead) return { value: null, source: "no_pools" };
  if (!sidesReported) return { value: null, source: "unavailable" };
  const tliq = num(tokenLiquidity);
  return { value: tliq ? Math.min(computed, tliq) : computed, source: "pool_counter" };
}

/** Name, symbol and logo: from Birdeye's exit-liquidity row when present, else from the token's side of a pool. */
export function identity(address, exitRow, rawMarkets) {
  if (exitRow && (exitRow.symbol || exitRow.name)) {
    return { symbol: exitRow.symbol ?? null, name: exitRow.name ?? null, logo: exitRow.logo_uri ?? null };
  }
  for (const m of rawMarkets || []) {
    for (const side of [m.base, m.quote]) {
      if (side && typeof side === "object" && sameAddress(side.address, address)) return { symbol: side.symbol ?? null, name: null, logo: side.icon ?? null };
    }
  }
  return { symbol: null, name: null, logo: null };
}
