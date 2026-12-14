import { guard } from "./_lib/guard.mjs";
// GET /api/overview?address=<mint>[&chain=solana][&frames=1h,4h,24h]
// Card 2 · Token Overview + Money Flow: price, market cap, liquidity, holders, and money flow per requested frame,
// from GET /defi/token_overview?frames=…&includes=money_flow (one call).
import { BirdeyeError, birdeye } from "./_lib/birdeye.mjs";
import { overviewCard } from "./_lib/flow.mjs";
import { allow, cacheHeader, fail, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!allow(request, response, ["GET", "HEAD", "POST"])) return;
  try {
    const chain = inputs.chain(request.query.chain);
    const token = inputs.token(inputs.tokenParam(request.query));
    const frames = inputs.overviewFrames(request.query.frames);
    const ov = await birdeye("/defi/token_overview", {
      chain,
      params: { address: token, frames: frames.join(","), includes: "money_flow" },
    });
    if (!ov || (ov.price == null && !ov.symbol)) {
      throw new BirdeyeError("Birdeye has no overview for this token. Check the address.", 404);
    }
    const card = overviewCard(ov, frames);
    return send(response, 200, {
      card: "overview",
      chain,
      token,
      identity: { address: token, symbol: ov.symbol || null, name: ov.name || null, logo: ov.logoURI || null },
      frames,
      ...card,
      money_flow_returned: Object.keys(card.moneyFlow).length > 0,
      captured_at: new Date().toISOString(),
      source: "GET /defi/token_overview?includes=money_flow",
    }, cacheHeader(request));
  } catch (error) {
    return fail(response, error);
  }
}
