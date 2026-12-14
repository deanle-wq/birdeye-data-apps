import { guard } from "./_lib/guard.mjs";
// GET /api/market?symbol=<market> → overview, the 50 largest open positions by value, liquidation map.
// Birdeye returns open positions newest first unless asked to sort; sort_by=position_value makes the
// 50 the largest positions in the market (checked live on BTC, 2026-12-07), not the 50 newest.
import { BirdeyeError, perps } from "./_lib/birdeye.mjs";
import { fail, onlyGet, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import { deriveMap } from "./_lib/liquidation.mjs";

const POSITION_LIMIT = 50;
const POSITION_SORT = { sort_by: "position_value", sort_type: "desc" };

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGet(request, response)) return;
  try {
    const symbol = inputs.market(request.query.symbol);
    const overview = await perps("/perps/v1/token/overview", { token: symbol }).catch((error) => {
      if (error.status === 400) throw new BirdeyeError(`No Hyperliquid perps market called "${symbol}" on Birdeye.`, 404);
      throw error;
    });
    if (!overview || overview.price == null) {
      throw new BirdeyeError(`No Hyperliquid perps market called "${symbol}" on Birdeye.`, 404);
    }
    const [positions, mapResult] = await Promise.all([
      perps("/perps/v1/token/open_positions", { token: symbol, offset: 0, limit: POSITION_LIMIT, ...POSITION_SORT }),
      perps("/perps/v1/token/liquidation_map", { token: symbol }).catch(() => null),
    ]);
    const positionRows = Array.isArray(positions) ? positions : [];
    const providerMap = Array.isArray(mapResult) && mapResult.length > 0;
    return send(
      response,
      200,
      {
        symbol,
        overview,
        positions: positionRows,
        liquidation_map: providerMap ? mapResult : deriveMap(positionRows, Number(overview.price || 0)),
        captured_at: new Date().toISOString(),
        methodology: { map_mode: providerMap ? "provider" : "derived", position_limit: POSITION_LIMIT, position_sort: "position_value desc" },
      },
      "s-maxage=300, stale-while-revalidate=60",
    );
  } catch (error) {
    return fail(response, error);
  }
}
