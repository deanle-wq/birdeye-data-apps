import { guard } from "./_lib/guard.mjs";
// GET  /api/pulse?cards=…&chain=solana&signature=…&account=…&token=…&owner=…&days=30
//      serves a preset (or a read made in the last minute); other inputs answer 409 start_required.
// POST /api/pulse?<same query>   the Load / Reload button: a live read, 6 an hour per visitor (HEAVY_LIMIT_PER_HOUR).
// Birdeye cards: market, transaction, account, account-batch, inventory, token, metadata-batch. See _lib/pulse.mjs.
import { allow, checkPulse, pulseRoute, reply } from "./_lib/routes.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!allow(request, response, ["GET", "HEAD", "POST"])) return;
  const start = request.method === "POST";
  if (start) {
    const refused = checkPulse(request.query);
    if (refused) return reply(response, refused);
    if (!(await guard(request, response, { heavy: true }))) return;
  }
  return reply(response, await pulseRoute(request.query, { start }));
}
