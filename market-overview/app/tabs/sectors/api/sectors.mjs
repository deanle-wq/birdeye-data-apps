import { guard } from "./_lib/guard.mjs";
// GET /api/sectors?chain=<chain>&tokens=<a>,<b>…[&protocols=<slug>,…]
// GET /api/sectors?chain=<chain>&top=<N>[&protocols=…]            (top N tokens by 24h volume, the top-volume skill)
// → price, 24h change, 24h volume, liquidity and market cap per token from Birdeye, plus protocol revenue (DefiLlama, optional).
// Every answer is kept 60 s per input (this instance, plus the CDN for a GET); `refresh=1` on a GET changes nothing.
// POST (same query, the Reload / Load button) reads live. A list over 20 tokens (WIDE_TOKENS) is a large job: a GET serves it
// only from the last minute's read, else answers 409 start_required; its POST counts toward the heavy limit (6 an hour).
import { BirdeyeError, birdeye, hasKey } from "./_lib/birdeye.mjs";
import { cached, peek } from "./_lib/cache.mjs";
import { allow, fail, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import { attachRevenue, byAddress, chunks, keyOf, rowFromBatch, rowFromList, totals } from "./_lib/sectors.mjs";
import * as defillama from "./_lib/providers/defillama.mjs";

async function topRows(chain, n) {
  const data = await birdeye("/defi/v3/token/list", { sort_by: "volume_24h_usd", sort_type: "desc", offset: 0, limit: n }, chain);
  return { rows: (data?.items || []).map(rowFromList), missing: [] };
}

async function listRows(chain, addresses) {
  const parts = chunks(addresses);
  // meta-data only names the rows: a failed call costs the symbols, not the board
  const optional = (promise) => promise.catch((error) => { if (error.status === 503) throw error; return {}; });
  const [trade, market, meta] = await Promise.all([
    Promise.all(parts.map((p) => birdeye("/defi/v3/token/trade-data/multiple", { list_address: p.join(",") }, chain))),
    Promise.all(parts.map((p) => birdeye("/defi/v3/token/market-data/multiple", { list_address: p.join(",") }, chain))),
    Promise.all(parts.map((p) => optional(birdeye("/defi/v3/token/meta-data/multiple", { list_address: p.join(",") }, chain)))),
  ]);
  const t = byAddress(trade, chain), m = byAddress(market, chain), md = byAddress(meta, chain);
  const rows = [];
  const missing = [];
  for (const address of addresses) {
    const key = keyOf(address, chain);
    const row = rowFromBatch(address, t.get(key), m.get(key), md.get(key));
    if (row) rows.push(row);
    else missing.push(address);
  }
  return { rows, missing };
}

const TTL_MS = 60_000;

function limits() {
  return {
    max_tokens: inputs.MAX_TOKENS,
    max_top: inputs.MAX_TOP,
    max_protocols: inputs.MAX_PROTOCOLS,
    wide_tokens: inputs.WIDE_TOKENS,
    live_reads_per_hour: Number(process.env.HEAVY_LIMIT_PER_HOUR) || 6,
    churn_v_to_l: 200,
  };
}

async function readBoard(board) {
  const [{ rows, missing }, revenue] = await Promise.all([
    board.top ? topRows(board.chain, board.top) : listRows(board.chain, board.tokens),
    defillama.revenue(board.protocols),
  ]);
  if (!rows.length) {
    throw new BirdeyeError(board.top
      ? `Birdeye returned no tokens for ${board.chain}.`
      : `Birdeye has no market data for ${board.tokens.length === 1 ? "this address" : "any of these addresses"} on ${board.chain}. Check the addresses and the chain.`, 404);
  }
  rows.sort((a, b) => (b.volume_24h || 0) - (a.volume_24h || 0));
  const { unmatched } = attachRevenue(rows, revenue, board.chain);
  return {
    chain: board.chain,
    mode: board.top ? "top-volume" : "list",
    top: board.top,
    rows,
    missing,
    totals: totals(rows, revenue),
    revenue: revenue ? { provider: "defillama", protocols: revenue, unmatched: unmatched.map((p) => p.slug) } : null,
    captured_at: new Date().toISOString(),
    source: `Birdeye Data · x-chain: ${board.chain}${revenue ? " · revenue: DefiLlama" : ""}`,
  };
}

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!allow(request, response, ["GET", "HEAD", "POST"])) return;
  try {
    const board = inputs.board(request.query);
    const start = request.method === "POST";
    const wide = inputs.isWide(board);
    const key = JSON.stringify(["sectors", board.chain, board.tokens, board.top, board.protocols]);
    if (wide && !start && !peek(key)) {
      const lim = limits();
      return send(response, 409, {
        error: `This board lists ${board.tokens.length} tokens. Over ${lim.wide_tokens} is a large job (${inputs.callsFor(board)} Birdeye calls), so opening the link does not read it. Press Load to read it (${lim.live_reads_per_hour} large boards an hour per visitor).`,
        start_required: true,
        calls: inputs.callsFor(board),
        limits: lim,
      });
    }
    if (wide && start && hasKey() && !(await guard(request, response, { heavy: true }))) return;
    const body = await cached(key, TTL_MS, () => readBoard(board), { fresh: start });
    return send(response, 200, { ...body, limits: limits() }, start ? "no-store" : "public, s-maxage=60, stale-while-revalidate=120");
  } catch (error) {
    return fail(response, error);
  }
}
