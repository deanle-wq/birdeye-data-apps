import { guard } from "./_lib/guard.mjs";
// GET /api/holder-trend?address=<mint>&chain=solana&trend=4D|30D|90D[&refresh=1]
// → holder count and price per hour (4D) or day (30D, 90D), from the source tool token-holder-correlation.
// Two Birdeye calls per request; cached at the edge for ten minutes.
import { CACHE_10_MIN, fail, onlyGet, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import { fetchHolderTrend } from "./_lib/trend.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGet(request, response)) return;
  try {
    const chain = inputs.chain(request.query.chain);
    const address = inputs.address(request.query.address, chain);
    const window = inputs.trend(request.query.trend);
    const trend = await fetchHolderTrend(address, chain, window);
    return send(response, 200, trend, inputs.refresh(request.query.refresh) ? "no-store" : CACHE_10_MIN);
  } catch (error) {
    return fail(response, error);
  }
}
