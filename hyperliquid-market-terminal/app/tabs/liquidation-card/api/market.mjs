import { guard } from "./_lib/guard.mjs";
// GET /api/market?symbol=<market> → liquidation map and overview for one Hyperliquid perp market.
// The card refreshes every 5 s (paused while the browser tab is hidden). Two caches keep that cheap:
//   - this instance answers one market from memory for 5 s, and concurrent requests share one read,
//     so it makes at most 2 Birdeye calls per market per 5 s however many viewers or ?refresh=1 clicks;
//   - the edge caches the answer for 5 s (s-maxage), shared by every viewer of the market.
// ?refresh=1 (the reload button) only skips the edge cache, never the 5-s memory cache, and every
// request counts against the per-minute limit in _lib/guard.mjs.
import { BirdeyeError, hasKey, perps } from "./_lib/birdeye.mjs";
import { fail, onlyGet, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";

export const MEMO_MS = 5_000;
const MEMO_MAX = 200; // markets kept in memory
const memo = new Map(); // symbol -> { at, body }
const pending = new Map(); // symbol -> Promise<body>

async function read(symbol) {
  const [map, overview] = await Promise.all([
    perps("/perps/v1/token/liquidation_map", { token: symbol }),
    perps("/perps/v1/token/overview", { token: symbol }),
  ]).catch((error) => {
    if (error.status === 400) throw new BirdeyeError(`No Hyperliquid perps market called "${symbol}" on Birdeye.`, 404);
    throw error;
  });
  if (!overview || overview.price == null) throw new BirdeyeError(`No Hyperliquid perps market called "${symbol}" on Birdeye.`, 404);
  return { market: symbol, map: Array.isArray(map) ? map : [], overview, captured_at: new Date().toISOString(), source: "Birdeye Data · Hyperliquid perps" };
}

function cached(symbol) {
  const hit = memo.get(symbol);
  if (hit && Date.now() - hit.at < MEMO_MS) return Promise.resolve(hit.body);
  if (!pending.has(symbol)) {
    pending.set(symbol, read(symbol)
      .then((body) => {
        memo.delete(symbol);
        if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value);
        memo.set(symbol, { at: Date.now(), body });
        return body;
      })
      .finally(() => pending.delete(symbol)));
  }
  return pending.get(symbol);
}

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGet(request, response)) return;
  try {
    const symbol = inputs.market(request.query.symbol);
    // No key: answer 503 even when a market is still in memory (birdeye() throws the message).
    const body = hasKey() ? await cached(symbol) : await read(symbol);
    const noStore = request.query.refresh === "1";
    return send(response, 200, body, noStore ? "no-store" : "public, s-maxage=5, stale-while-revalidate=10");
  } catch (error) {
    return fail(response, error);
  }
}
