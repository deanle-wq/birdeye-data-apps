import { guard } from "./_lib/guard.mjs";
// GET /api/wallet?wallet=0x…&type=overview|open_positions → one Hyperliquid account.
import { perps } from "./_lib/birdeye.mjs";
import { fail, onlyGet, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";

const ENDPOINTS = {
  overview: "/perps/v1/wallet/overview",
  open_positions: "/perps/v1/wallet/open_positions",
};

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGet(request, response)) return;
  try {
    const wallet = inputs.wallet(request.query.wallet);
    const type = String(request.query.type || "");
    if (!Object.hasOwn(ENDPOINTS, type)) return send(response, 400, { error: "Unknown wallet query." });
    const params = type === "open_positions" ? { wallet, offset: 0, limit: 50 } : { wallet };
    const data = await perps(ENDPOINTS[type], params);
    return send(response, 200, { data }, "s-maxage=60, stale-while-revalidate=30");
  } catch (error) {
    return fail(response, error);
  }
}
