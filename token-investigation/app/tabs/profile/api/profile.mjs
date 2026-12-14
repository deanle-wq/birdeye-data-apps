import { guard } from "./_lib/guard.mjs";
// GET /api/profile?address=<token>&chain=<chain> → overview, security flags and top markets.
import { CACHE_1_MIN, fail, onlyGet, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import { fetchProfile } from "./_lib/profile.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGet(request, response)) return;
  try {
    const chain = inputs.chain(request.query.chain);
    const address = inputs.address(request.query.address, chain);
    return send(response, 200, await fetchProfile(address, chain), CACHE_1_MIN);
  } catch (error) {
    return fail(response, error);
  }
}
