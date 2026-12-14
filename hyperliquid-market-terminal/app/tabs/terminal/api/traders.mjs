import { guard } from "./_lib/guard.mjs";
// GET /api/traders?timeframe=1d|7d|30d|all → top 20 Hyperliquid perps traders (venue-wide).
import { perps } from "./_lib/birdeye.mjs";
import { fail, onlyGet, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGet(request, response)) return;
  try {
    const timeframe = inputs.timeframe(request.query.timeframe);
    const data = await perps("/perps/v1/wallet/list", { time_frame: timeframe, sort_order: "desc", offset: 0, limit: 20 });
    return send(
      response,
      200,
      { traders: Array.isArray(data) ? data : [], captured_at: new Date().toISOString() },
      "s-maxage=300, stale-while-revalidate=60",
    );
  } catch (error) {
    return fail(response, error);
  }
}
