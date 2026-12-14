import { guard, HEAVY_PER_HOUR } from "./_lib/guard.mjs";
// GET /api/config → what this deployment can do, so the page can say so before a scan.
// No Birdeye call.
import { hasKey } from "./_lib/birdeye.mjs";
import { onlyGet, send } from "./_lib/http.mjs";
import { DEFAULT_DEPTH, DEPTHS, FREE_DEPTH, identityBatchesPerHour, maxDepth } from "./_lib/inputs.mjs";
import { DOMAIN_SUFFIX } from "./_lib/scan.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGet(request, response)) return;
  const ceiling = maxDepth();
  return send(response, 200, {
    has_key: hasKey(),
    chain: "solana",
    domain_suffix: DOMAIN_SUFFIX,
    max_depth: ceiling,
    depths: DEPTHS.filter((depth) => depth <= ceiling),
    link_depth: DEFAULT_DEPTH,
    free_depth: FREE_DEPTH,
    deep_scans_per_hour: HEAVY_PER_HOUR,
    identity_batches_per_hour: identityBatchesPerHour(),
  });
}
