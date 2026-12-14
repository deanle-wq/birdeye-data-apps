import { guard } from "./_lib/guard.mjs";
// GET /api/token?address=<mint>[&chain=solana]
// Name, symbol and logo for the page title, from GET /defi/v3/token/meta-data/single.
// The cards never depend on it: when it fails, the page shows the short address.
import { birdeye } from "./_lib/birdeye.mjs";
import { allow, cacheHeader, fail, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!allow(request, response, ["GET", "HEAD"])) return;
  try {
    const chain = inputs.chain(request.query.chain);
    const token = inputs.token(inputs.tokenParam(request.query));
    const meta = await birdeye("/defi/v3/token/meta-data/single", { chain, params: { address: token } });
    return send(response, 200, {
      chain,
      address: token,
      symbol: meta?.symbol || null,
      name: meta?.name || null,
      logo: meta?.logo_uri || null,
    }, cacheHeader(request, 300));
  } catch (error) {
    return fail(response, error);
  }
}
