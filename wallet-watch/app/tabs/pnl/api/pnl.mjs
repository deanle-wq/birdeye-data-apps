import { guard } from "./_lib/guard.mjs";
// GET /api/pnl?wallet=<address>&chain=<chain>&duration=<all|90d|30d|7d|24h>&offset=<n>
// → one page (100 tokens) of realized and unrealized PnL per token, from Birdeye POST /wallet/v2/pnl/details,
//   plus the wallet summary Birdeye returns with it, and token names/logos from /defi/v3/token/meta-data/multiple.
// One page is a cheap read (two Birdeye calls). A GET is answered from this server's saved answer for the same
// inputs when it has one (kept 30 s; extra parameters such as ?refresh=1 do not skip it), else read.
// POST with the same inputs as a JSON body (the page's Refresh numbers button) reads fresh.
import { fail, getOrPost, inputsOf, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import { walletPnl } from "./_lib/pnl.mjs";
import { remember } from "./_lib/memo.mjs";

const SHARED_CACHE = "public, s-maxage=30, stale-while-revalidate=30";
const KEEP_SECONDS = 30;

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!getOrPost(request, response)) return;
  try {
    const run = request.method === "POST";
    const q = inputsOf(request);
    const target = inputs.wallet(q.wallet);
    const chain = inputs.chain(q.chain, target.kind);
    const duration = inputs.duration(q.duration);
    const offset = inputs.offset(q.offset);
    const key = JSON.stringify([target.address.toLowerCase(), chain, duration, offset]);
    const page = await remember(key, KEEP_SECONDS, async () => ({
      ...(await walletPnl(chain, target.address, { duration, offset })),
      generated_at: new Date().toISOString(),
    }), { fresh: run });
    return send(response, 200, page, run ? "no-store" : SHARED_CACHE);
  } catch (error) {
    return fail(response, error);
  }
}
