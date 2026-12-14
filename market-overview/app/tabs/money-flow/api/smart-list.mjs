import { guard } from "./_lib/guard.mjs";
// GET /api/smart-list?address=<mint>[&chain=solana][&interval=1d][&sort=smart_traders_no][&style=all]
// Card 6 · Smart Money token list: the tokens Birdeye's smart traders are in, one page of 20, from
// GET /smart-money/v1/token/list. The address is optional: when given, the card says where that token ranks.
import { birdeye } from "./_lib/birdeye.mjs";
import { smartListCard } from "./_lib/flow.mjs";
import { allow, cacheHeader, fail, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!allow(request, response, ["GET", "HEAD", "POST"])) return;
  try {
    const chain = inputs.chain(request.query.chain);
    const raw = inputs.tokenParam(request.query);
    const token = raw ? inputs.token(raw) : null;
    const interval = inputs.interval(request.query.interval);
    const sort = inputs.sort(request.query.sort);
    const style = inputs.traderStyle(request.query.style);
    const rows = await birdeye("/smart-money/v1/token/list", {
      chain,
      params: { interval, trader_style: style, sort_by: sort, sort_type: "desc", offset: 0, limit: inputs.SMART_LIST_LIMIT },
    });
    const card = smartListCard(rows, token);
    return send(response, 200, {
      card: "smart-list",
      chain,
      token,
      interval,
      sort,
      style,
      ...card,
      empty: card.list.length === 0,
      captured_at: new Date().toISOString(),
      source: "GET /smart-money/v1/token/list",
    }, cacheHeader(request, 120));
  } catch (error) {
    return fail(response, error);
  }
}
