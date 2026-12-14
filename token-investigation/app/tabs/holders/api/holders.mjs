import { guard } from "./_lib/guard.mjs";
// GET /api/holders?address=<mint>&chain=solana[&refresh=1]
// → token name, supply and its top 500 holders, everything the bubble map needs.
// About 6 Birdeye calls per token; cached at the edge for ten minutes.
import { CACHE_10_MIN, fail, onlyGet, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import { fetchHolderMap } from "./_lib/holders.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGet(request, response)) return;
  try {
    const chain = inputs.chain(request.query.chain);
    const address = inputs.address(request.query.address, chain);
    const map = await fetchHolderMap(address, chain);
    return send(response, 200, map, inputs.refresh(request.query.refresh) ? "no-store" : CACHE_10_MIN);
  } catch (error) {
    return fail(response, error);
  }
}
