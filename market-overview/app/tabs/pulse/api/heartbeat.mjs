import { guard } from "./_lib/guard.mjs";
// GET /api/heartbeat?chain=solana[&exclude=<signature>]
// Live compute heartbeat from a Solana RPC (as in the source); no Birdeye key. See _lib/providers/solana-rpc.mjs.
import { allow, heartbeatRoute, reply } from "./_lib/routes.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!allow(request, response, ["GET", "HEAD"])) return;
  return reply(response, await heartbeatRoute(request.query));
}
