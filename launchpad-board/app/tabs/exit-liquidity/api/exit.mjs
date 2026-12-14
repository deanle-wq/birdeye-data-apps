import { guard } from "./_lib/guard.mjs";
// GET /api/exit?tokens=<address>[,<address>…]&chain=<chain>[&assets=ETH,USDC…][&refresh=1]
// → for each token, how much of it you could sell into the quality-asset side of its pools.
import { BirdeyeError, birdeye } from "./_lib/birdeye.mjs";
import { exitValue, identity, num, POOL_MARKET_LIMIT, poolEstimate, slimMarket } from "./_lib/exit.mjs";
import { fail, onlyGet, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";

const CONCURRENCY = 2;

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const key = (chain, address) => (chain === "solana" ? address : address.toLowerCase());

/** Birdeye's own exit-liquidity number per token; single endpoint for one token, /multiple for more. */
async function birdeyeExit(addresses, chain) {
  try {
    const rows = addresses.length === 1
      ? [await birdeye("/defi/v3/token/exit-liquidity", { address: addresses[0] }, chain)]
      : (await birdeye("/defi/v3/token/exit-liquidity/multiple", { list_address: addresses.join(",") }, chain))?.items || [];
    const map = new Map();
    for (const row of rows) if (row) map.set(key(chain, String(row.address || row.token || "")), row);
    return { available: true, note: null, map };
  } catch (error) {
    if (error.status === 503 || error.status === 429) throw error;
    // e.g. "Chain solana not supported": fall back to the pool estimate for every token
    return { available: false, note: error.message.replace(/^Birdeye request failed: /, ""), map: new Map() };
  }
}

/** Token-level liquidity, price and market cap: the cap for the pool estimate (the source read it from /defi/v3/token/list). */
async function marketData(addresses, chain) {
  try {
    const data = await birdeye("/defi/v3/token/market-data/multiple", { list_address: addresses.join(",") }, chain);
    const map = new Map();
    for (const [address, row] of Object.entries(data || {})) if (row) map.set(key(chain, address), row);
    return map;
  } catch (error) {
    if (error.status === 503) throw error;
    return new Map();
  }
}

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGet(request, response)) return;
  try {
    const chain = inputs.chain(request.query.chain);
    const addresses = inputs.tokens(request.query.tokens ?? request.query.token, chain);
    const assets = inputs.assets(request.query.assets, chain);

    const [exitRes, market] = await Promise.all([birdeyeExit(addresses, chain), marketData(addresses, chain)]);
    const marketRows = await mapLimit(addresses, CONCURRENCY, async (address) => {
      try {
        const data = await birdeye("/defi/v2/markets", { address, limit: POOL_MARKET_LIMIT, offset: 0 }, chain);
        return { items: data?.items || [], total: data?.total ?? null, error: null };
      } catch (error) {
        if (error.status === 503) throw error;
        return { items: [], total: null, error: error.message };
      }
    });

    const rows = addresses.map((address, i) => {
      const exitRow = exitRes.map.get(key(chain, address)) || null;
      const md = market.get(key(chain, address)) || {};
      const raw = marketRows[i];
      const est = poolEstimate(raw.items.map((m) => slimMarket(m, address)), assets);
      const tokenLiquidity = md.liquidity || null; // 0 means Birdeye has no figure: shown as none, and no cap
      let pick = exitValue({ birdeye: exitRow?.exit_liquidity, computed: est.computed, tokenLiquidity, poolsRead: raw.items.length, sidesReported: est.sidesReported });
      if (pick.source === "no_pools" && raw.error) pick = { value: null, source: "error" }; // the pools call failed (e.g. rate limit), not "no pools"
      return {
        address,
        ...identity(address, exitRow, raw.items),
        price: md.price ?? exitRow?.price?.value ?? null,
        liquidity: tokenLiquidity,
        market_cap: md.market_cap ?? null,
        exit_liquidity: pick.value,
        exit_source: pick.source,
        birdeye_exit_liquidity: exitRow?.exit_liquidity ?? null,
        pool_estimate: est.sidesReported ? est.computed : null,
        exit_share: pick.value != null && num(tokenLiquidity) ? pick.value / num(tokenLiquidity) : null,
        markets_total: raw.total,
        pools_read: raw.items.length,
        pools_error: raw.error,
        pools: est.pools.slice(0, POOL_MARKET_LIMIT).map(({ name, counter, counter_liquidity, liquidity, counted, address: pool }) => ({ pool, name, counter, counter_liquidity, liquidity, counted })),
      };
    });

    if (rows.every((r) => r.exit_source === "no_pools" && r.liquidity == null)) {
      throw new BirdeyeError(`Birdeye has no pools or market data for ${addresses.length === 1 ? "this token" : "these tokens"} on ${chain}. Check the addresses and the chain.`, 404);
    }

    rows.sort((a, b) => (b.exit_liquidity ?? -1) - (a.exit_liquidity ?? -1));
    const summary = {
      tokens: rows.length,
      total_exit_liquidity: rows.reduce((s, r) => s + num(r.exit_liquidity), 0),
      total_liquidity: rows.reduce((s, r) => s + num(r.liquidity), 0),
      from_birdeye: rows.filter((r) => r.exit_source === "birdeye").length,
      from_pools: rows.filter((r) => r.exit_source === "pool_counter").length,
      unavailable: rows.filter((r) => ["unavailable", "no_pools", "error"].includes(r.exit_source)).length,
    };

    const noStore = request.query.refresh === "1";
    return send(
      response,
      200,
      {
        chain,
        assets,
        birdeye_exit: { available: exitRes.available, note: exitRes.note },
        summary,
        tokens: rows,
        limits: { max_tokens: inputs.MAX_TOKENS, pools_per_token: POOL_MARKET_LIMIT },
        captured_at: new Date().toISOString(),
        source: `Birdeye Data · x-chain: ${chain}`,
      },
      noStore ? "no-store" : "public, s-maxage=60, stale-while-revalidate=120",
    );
  } catch (error) {
    return fail(response, error);
  }
}
