// Pool calculations, ported from the source's fetch_b20_base.py (slim_market, candle and the
// pool-monitor block of build_details_and_pools), for one token instead of the top 50.

export const POOL_MARKET_LIMIT = 20; // source POOL_MARKET_LIMIT: pools per token (markets come liquidity-desc)
export const OHLCV_DAYS = 7; // source OHLCV_DAYS: 1H candles for the price chart
export const TOP_POOLS = 25; // source: pools.top kept the 25 deepest

export const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

function sameAddress(a, b) {
  if (!a || !b) return false;
  return a === b || (a.startsWith("0x") && a.toLowerCase() === b.toLowerCase());
}

/**
 * One Birdeye market row → the fields the monitor reads (source slim_market).
 * `counter` is the other side of the pair from `token`. The source read the base side, which is the
 * same thing for B20 pools on Base (the token is the quote side); on other chains the token is often
 * the base side, so the side is picked by address. If neither side matches, the base side is used.
 */
export function slimMarket(m, token) {
  const base = m.base && typeof m.base === "object" ? m.base : { symbol: m.base };
  const quote = m.quote && typeof m.quote === "object" ? m.quote : { symbol: m.quote };
  const tokenIsBase = sameAddress(base.address, token);
  const tokenIsQuote = !tokenIsBase && sameAddress(quote.address, token);
  const other = tokenIsBase ? quote : base;
  const price = m.price == null ? null : num(m.price); // Birdeye: 1 base = price quote
  return {
    address: m.address,
    source: m.source,
    name: m.name,
    counter: other.symbol ?? null,
    counter_address: other.address ?? null,
    token_side: tokenIsBase ? "base" : tokenIsQuote ? "quote" : null,
    base_liquidity: m.baseLiquidity ?? null,
    quote_liquidity: m.quoteLiquidity ?? null,
    counter_liquidity: (tokenIsBase ? m.quoteLiquidity : m.baseLiquidity) ?? null,
    liquidity: m.liquidity ?? null,
    volume24h: m.volume24h ?? null,
    trade24h: m.trade24h ?? null,
    unique_wallet_24h: m.uniqueWallet24h ?? null,
    price,
    // the token priced in the counter asset, so every row reads "1 TOKEN = x COUNTER"
    token_price_in_counter: price == null ? null : tokenIsBase ? price : price ? 1 / price : null,
    created_at: m.createdAt ?? null,
  };
}

/** The token's own symbol and logo, read from whichever side of its pools it sits on. */
export function tokenIdentity(items, token) {
  for (const m of items || []) {
    for (const side of [m.base, m.quote]) {
      if (side && typeof side === "object" && sameAddress(side.address, token)) {
        return { address: token, symbol: side.symbol ?? null, logo: side.icon ?? null, decimals: side.decimals ?? null };
      }
    }
  }
  return { address: token, symbol: null, logo: null, decimals: null };
}

/** OHLCV row → {t, c, v}; `v` is token units, so USD volume is approximated as v × close (source candle). */
export function candle(c) {
  const close = c.c ?? c.close ?? null;
  const unix = c.unixTime || c.t || c.time;
  const vol = c.v;
  const vUsd = vol != null && close != null ? Math.round(num(vol) * num(close)) : 0;
  return { t: unix, c: close, v: vUsd };
}

/** Pool monitor block of the source, for one token's markets. */
export function aggregate(pools, totalMarkets) {
  const byCounter = new Map();
  for (const p of pools) {
    const c = p.counter || "?";
    const g = byCounter.get(c) || { asset: c, pool_count: 0, liquidity: 0, volume24h: 0 };
    g.pool_count += 1;
    g.liquidity += num(p.liquidity);
    g.volume24h += num(p.volume24h);
    byCounter.set(c, g);
  }
  const totalTvl = pools.reduce((s, p) => s + num(p.liquidity), 0);
  const byCounterList = [...byCounter.values()].sort((a, b) => b.liquidity - a.liquidity);
  for (const g of byCounterList) g.share = totalTvl ? (g.liquidity / totalTvl) * 100 : 0;

  const top = [...pools]
    .sort((a, b) => num(b.liquidity) - num(a.liquidity))
    .slice(0, TOP_POOLS)
    .map((p) => ({
      ...p,
      liquidity: num(p.liquidity),
      volume24h: num(p.volume24h),
      turnover: num(p.liquidity) ? num(p.volume24h) / num(p.liquidity) : null,
    }));

  return {
    total_tvl: totalTvl,
    volume24h: pools.reduce((s, p) => s + num(p.volume24h), 0),
    trades24h: pools.reduce((s, p) => s + num(p.trade24h), 0),
    aggregated_pools: pools.length,
    total_markets: totalMarkets == null ? null : num(totalMarkets),
    counter_assets: byCounterList.length,
    by_counter: byCounterList,
    top,
  };
}
