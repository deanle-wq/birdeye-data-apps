import { guard } from "./_lib/guard.mjs";
// GET /api/early-buyers?address=<token>&chain=bsc&mode=minutes|wallets&n=5[&from=<unix|ISO>][&refresh=1]
// → the first buyers of a token (first N minutes after creation, or the first N wallets),
//   what each bought, what it holds now, and the totals. About 3 + pages + wallets calls.
import { CACHE_5_MIN, fail, onlyGet, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import { checkEarlyBuyers } from "./_lib/early.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGet(request, response)) return;
  try {
    const q = request.query || {};
    const chain = inputs.chain(q.chain);
    const address = inputs.address(q.address, chain);
    const mode = inputs.mode(q.mode);
    const n = inputs.n(q.n, mode);
    const from = inputs.from(q.from);
    const result = await checkEarlyBuyers({ address, chain, mode, n, from });
    return send(response, 200, result, inputs.refresh(q.refresh) ? "no-store" : CACHE_5_MIN);
  } catch (error) {
    return fail(response, error);
  }
}
