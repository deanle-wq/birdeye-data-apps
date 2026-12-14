import { guard } from "./_lib/guard.mjs";
// GET /api/dev?wallet=<solana address>&check=<0-250>&min_liquidity=<usd>
// → every token the wallet created, from pump.fun's public API (required: Birdeye has no created-by list),
//   with the top `check` tokens by pump.fun market cap re-checked live on Birdeye
//   (GET /defi/v3/token/market-data/multiple, 20 a call): still trading (liquidity >= min_liquidity) or faded.
// A bounded read: at most 250 tokens checked = 13 Birdeye calls. A GET is answered from this server's saved answer
// for the same inputs when it has one (kept 120 s; extra parameters such as ?refresh=1 do not skip it), else read.
// POST with the same inputs as a JSON body (the page's Refresh numbers button) reads fresh.
import { fail, getOrPost, inputsOf, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import { BirdeyeError, hasKey } from "./_lib/birdeye.mjs";
import { devWallet } from "./_lib/dev.mjs";
import { remember } from "./_lib/memo.mjs";

const SHARED_CACHE = "public, s-maxage=120, stale-while-revalidate=120";
const KEEP_SECONDS = 120;

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!getOrPost(request, response)) return;
  try {
    const run = request.method === "POST";
    const query = inputs.all(inputsOf(request));
    if (!hasKey()) throw new BirdeyeError("BIRDEYE_API_KEY is not set on the server: put it in app/.env for a local run, or in the Vercel project's Environment Variables.", 503);
    const payload = await remember(JSON.stringify(query), KEEP_SECONDS, async () => ({
      ...(await devWallet(query)),
      generated_at: new Date().toISOString(),
    }), { fresh: run });
    return send(response, 200, payload, run ? "no-store" : SHARED_CACHE);
  } catch (error) {
    return fail(response, error);
  }
}
