import { guard } from "./_lib/guard.mjs";
// GET /api/flow?address=<mint>[&chain=solana][&frames=1h,4h,8h,24h]
// Card 1 · Token Money Flow: smart money, KOL and whale net buying per frame, from POST /defi/v3/token/money-flow.
import { BirdeyeError, birdeye } from "./_lib/birdeye.mjs";
import { moneyFlowCard } from "./_lib/flow.mjs";
import { allow, cacheHeader, fail, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!allow(request, response, ["GET", "HEAD", "POST"])) return;
  try {
    const chain = inputs.chain(request.query.chain);
    const token = inputs.token(inputs.tokenParam(request.query));
    const frames = inputs.flowFrames(request.query.frames);
    const rows = await birdeye("/defi/v3/token/money-flow", {
      method: "POST",
      chain,
      body: { token_address: token, wallet_tags: inputs.WALLET_TAGS, frames },
    });
    if (!Array.isArray(rows) || !rows.length) {
      throw new BirdeyeError("Birdeye returned no money flow for this token. It may not be a traded Solana token.", 404);
    }
    const card = moneyFlowCard(rows, inputs.WALLET_TAGS, frames);
    return send(response, 200, {
      card: "flow",
      chain,
      token,
      frames,
      tags: inputs.WALLET_TAGS,
      ...card,
      captured_at: new Date().toISOString(),
      source: "POST /defi/v3/token/money-flow",
    }, cacheHeader(request));
  } catch (error) {
    return fail(response, error);
  }
}
