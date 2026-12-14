import { guard } from "./_lib/guard.mjs";
// GET /api/token?address=<mint> → name, symbol and logo of a Solana token.
// Run first in every scan: it also proves the address is a token Birdeye knows.
import { CACHE_10_MIN, fail, onlyGet, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import { fetchMetadata } from "./_lib/scan.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGet(request, response)) return;
  try {
    const address = inputs.address(request.query.address);
    const token = await fetchMetadata(address);
    return send(response, 200, { address, token }, CACHE_10_MIN);
  } catch (error) {
    return fail(response, error);
  }
}
