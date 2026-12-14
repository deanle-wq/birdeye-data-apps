import { guard } from "./_lib/guard.mjs";
// GET /api/config → whether this deployment has a key, and the accepted chains and ranges. No Birdeye call.
import { hasKey } from "./_lib/birdeye.mjs";
import { onlyGet, send } from "./_lib/http.mjs";
import { CHAINS, DEFAULT_CHAIN, DEFAULT_RANGE, RANGES } from "./_lib/inputs.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGet(request, response)) return;
  return send(response, 200, { has_key: hasKey(), chains: CHAINS, default_chain: DEFAULT_CHAIN, ranges: Object.keys(RANGES), default_range: DEFAULT_RANGE });
}
