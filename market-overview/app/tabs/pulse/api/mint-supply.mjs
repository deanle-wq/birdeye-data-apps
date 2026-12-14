import { guard } from "./_lib/guard.mjs";
// GET /api/mint-supply?mints=<mint>,…[&chain=solana]   (up to 10 mints)
// Live confirmed supply per mint from a Solana RPC (as in the source); no Birdeye key. See _lib/providers/solana-rpc.mjs.
import { allow, reply, supplyRoute } from "./_lib/routes.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!allow(request, response, ["GET", "HEAD"])) return;
  return reply(response, await supplyRoute(request.query));
}
