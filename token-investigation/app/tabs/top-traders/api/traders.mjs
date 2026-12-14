import { guard } from "./_lib/guard.mjs";
// GET /api/traders?address=<token>&chain=&time_frame=&sort_by=&sort_type=&limit=
// → the token's top traders (Birdeye top_traders, 10 per call) with each wallet's PnL on the token.
import { CACHE_1_MIN, fail, onlyGet, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import { fetchTopTraders } from "./_lib/traders.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGet(request, response)) return;
  try {
    const chain = inputs.chain(request.query.chain);
    const address = inputs.address(request.query.address, chain);
    const opts = inputs.board(request.query);
    return send(response, 200, await fetchTopTraders(address, chain, opts), CACHE_1_MIN);
  } catch (error) {
    return fail(response, error);
  }
}
