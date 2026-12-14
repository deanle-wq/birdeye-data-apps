import { guard } from "./_lib/guard.mjs";
// GET /api/pools?token=<address>&chain=<chain>[&refresh=1]
// → one token's pools (liquidity, 24h volume, price per pool), grouped by the asset each pool pairs
//   the token with, plus 7 days of hourly candles for the price chart.
import { BirdeyeError, birdeye } from "./_lib/birdeye.mjs";
import { fail, onlyGet, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import { OHLCV_DAYS, POOL_MARKET_LIMIT, aggregate, candle, num, slimMarket, tokenIdentity } from "./_lib/pools.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGet(request, response)) return;
  try {
    const chain = inputs.chain(request.query.chain);
    const token = inputs.token(request.query.token, chain);
    const now = Math.floor(Date.now() / 1000);

    const [markets, ohlcv] = await Promise.all([
      birdeye("/defi/v2/markets", { address: token, limit: POOL_MARKET_LIMIT, offset: 0 }, chain).catch((error) => {
        if (error.status === 400) throw new BirdeyeError(`Birdeye has no pools for ${token} on ${chain}. ${error.message}`, 404);
        throw error;
      }),
      // The chart is secondary: like the source's safe(), a failed candle call leaves the chart empty.
      birdeye("/defi/ohlcv", { address: token, type: "1H", time_from: now - OHLCV_DAYS * 86400, time_to: now }, chain).catch((error) => {
        if (error.status === 503) throw error;
        return { items: [], error: error.message };
      }),
    ]);

    const items = markets?.items || [];
    if (!items.length) throw new BirdeyeError(`No pools found for ${token} on ${chain}. Check the address and the chain.`, 404);

    const pools = items.map((m) => ({ ...slimMarket(m, token), venue: null, venue_url: null }));
    const summary = aggregate(pools, markets.total ?? markets.totalCount ?? null);
    const candles = (ohlcv?.items || []).map(candle).filter((c) => c.c != null).sort((a, b) => num(a.t) - num(b.t));

    const noStore = request.query.refresh === "1";
    return send(
      response,
      200,
      {
        chain,
        token: tokenIdentity(items, token),
        pools: summary,
        ohlcv: candles,
        ohlcv_error: ohlcv?.error || null,
        venues: null, // Birdeye Data only: the pool's source (DEX) is shown under the pool id when Birdeye names it
        limits: { pools_per_token: POOL_MARKET_LIMIT, ohlcv_days: OHLCV_DAYS },
        captured_at: new Date().toISOString(),
        source: `Birdeye Data · x-chain: ${chain}`,
      },
      noStore ? "no-store" : "public, s-maxage=30, stale-while-revalidate=60",
    );
  } catch (error) {
    return fail(response, error);
  }
}
