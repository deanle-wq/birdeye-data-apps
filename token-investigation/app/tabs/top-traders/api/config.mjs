import { guard } from "./_lib/guard.mjs";
// GET /api/config → whether this deployment has a key, and the accepted options. No Birdeye call.
import { hasKey } from "./_lib/birdeye.mjs";
import { onlyGet, send } from "./_lib/http.mjs";
import { CHAINS, DEFAULTS, MAX_TRADERS, SORT_BY, SORT_TYPES, TIME_FRAMES } from "./_lib/inputs.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGet(request, response)) return;
  return send(response, 200, { has_key: hasKey(), chains: CHAINS, time_frames: TIME_FRAMES, sort_by: SORT_BY, sort_types: SORT_TYPES, max_traders: MAX_TRADERS, defaults: DEFAULTS });
}
