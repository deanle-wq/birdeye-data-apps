import { guard } from "./_lib/guard.mjs";
// GET /api/wallet?address=<token>&chain=&wallet=<wallet> → one wallet's PnL on the token.
import { CACHE_1_MIN, fail, onlyGet, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import { fetchWallet } from "./_lib/traders.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGet(request, response)) return;
  try {
    const chain = inputs.chain(request.query.chain);
    const address = inputs.address(request.query.address, chain);
    const wallet = inputs.address(request.query.wallet, chain, "wallet");
    return send(response, 200, await fetchWallet(address, chain, wallet), CACHE_1_MIN);
  } catch (error) {
    return fail(response, error);
  }
}
