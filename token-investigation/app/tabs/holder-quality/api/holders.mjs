import { guard } from "./_lib/guard.mjs";
// GET /api/holders?address=<mint>&offset=0&limit=100 → one page of the holder list.
// The browser pages through this up to the chosen scan depth. Pages inside the top FREE_DEPTH (500) holders are
// open; a page past them needs the ticket of a scan started with POST /api/scan (header x-scan-ticket) for this
// token and a depth that covers the page, so a link or a script cannot run a deep scan on its own.
import { CACHE_10_MIN, fail, onlyGet, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import { fetchHolderPage } from "./_lib/scan.mjs";
import { check } from "./_lib/ticket.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGet(request, response)) return;
  try {
    const address = inputs.address(request.query.address);
    const { offset, limit } = inputs.page(request.query);
    if (offset + limit > inputs.FREE_DEPTH) check(request.headers?.["x-scan-ticket"], address, offset + limit);
    const page = await fetchHolderPage(address, offset, limit);
    return send(response, 200, { address, offset, limit, ...page }, CACHE_10_MIN);
  } catch (error) {
    return fail(response, error);
  }
}
