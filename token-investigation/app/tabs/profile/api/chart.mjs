import { guard } from "./_lib/guard.mjs";
// GET /api/chart?address=<token>&chain=<chain>&range=1D|7D|30D|1Y → close prices for the line chart.
// Separate from /api/profile so switching the range does not refetch the rest of the page.
import { CACHE_1_MIN, fail, onlyGet, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import { fetchChart } from "./_lib/profile.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGet(request, response)) return;
  try {
    const chain = inputs.chain(request.query.chain);
    const address = inputs.address(request.query.address, chain);
    const range = inputs.range(request.query.range);
    return send(response, 200, await fetchChart(address, chain, range), CACHE_1_MIN);
  } catch (error) {
    return fail(response, error);
  }
}
