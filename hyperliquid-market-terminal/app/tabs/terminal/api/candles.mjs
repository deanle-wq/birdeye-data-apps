import { guard } from "./_lib/guard.mjs";
// GET /api/candles?symbol=<market> → last 24 h of 5-minute candles from Hyperliquid (optional provider).
import { fail, onlyGet, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import { candles } from "./_lib/providers/hyperliquid.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGet(request, response)) return;
  try {
    const symbol = inputs.market(request.query.symbol);
    const rows = await candles(symbol);
    if (!rows) return send(response, 503, { error: "Hyperliquid candles are unavailable right now." });
    return send(response, 200, { symbol, candles: rows, source: "Hyperliquid candleSnapshot" }, "s-maxage=60, stale-while-revalidate=30");
  } catch (error) {
    return fail(response, error);
  }
}
