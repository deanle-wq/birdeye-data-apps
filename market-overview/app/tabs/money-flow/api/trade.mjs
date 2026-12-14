import { guard } from "./_lib/guard.mjs";
// GET /api/trade?address=<mint>[&chain=solana][&window=24h]
// Card 3 · Trade Data (Single) + Money Flow: smart money and KOL beside every trader for one token,
// from GET /defi/v3/token/trade-data/single?includes=money_flow (one call).
import { BirdeyeError, birdeye } from "./_lib/birdeye.mjs";
import { tradeCard } from "./_lib/flow.mjs";
import { allow, cacheHeader, fail, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!allow(request, response, ["GET", "HEAD", "POST"])) return;
  try {
    const chain = inputs.chain(request.query.chain);
    const token = inputs.token(inputs.tokenParam(request.query));
    const window = inputs.window(request.query.window);
    const td = await birdeye("/defi/v3/token/trade-data/single", {
      chain,
      params: { address: token, includes: "money_flow" },
    });
    if (!td || !td.address) throw new BirdeyeError("Birdeye has no trade data for this token. Check the address.", 404);
    const card = tradeCard(td, window);
    return send(response, 200, {
      card: "trade",
      chain,
      token,
      window,
      ...card,
      money_flow_returned: Object.keys(card.moneyFlow).length > 0,
      captured_at: new Date().toISOString(),
      source: "GET /defi/v3/token/trade-data/single?includes=money_flow",
    }, cacheHeader(request));
  } catch (error) {
    return fail(response, error);
  }
}
