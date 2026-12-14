import { guard, HEAVY_PER_HOUR } from "./_lib/guard.mjs";
// POST /api/scan  { "address": <mint>, "depth": 100 | 200 | 500 | 1000 | 5000 | 10000 }   (Content-Type: application/json)
//   → { ticket, address, depth }: starts one scan. The page sends it when Scan holders is pressed (and once on a
//   link's page load, at the top 200 holders). No Birdeye call here.
// A scan deeper than FREE_DEPTH (500) holders is a large job: it counts against HEAVY_LIMIT_PER_HOUR (default 6)
// per visitor. Holder pages past 500 and every identity batch need the ticket (header x-scan-ticket).
import { BirdeyeError, hasKey } from "./_lib/birdeye.mjs";
import { fail, jsonBody, onlyPost, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import { issue, TICKET_SECONDS } from "./_lib/ticket.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyPost(request, response)) return;
  try {
    if (!/^application\/json\b/i.test(String(request.headers?.["content-type"] || ""))) {
      throw Object.assign(new Error("Send the scan as a JSON object (Content-Type: application/json)."), { status: 415 });
    }
    const body = jsonBody(request);
    const address = inputs.address(body.address);
    const depth = inputs.depth(body.depth);
    if (!hasKey()) throw new BirdeyeError("Live scans are off: BIRDEYE_API_KEY is not set on the server (app/.env for a local run, or the Vercel project's Environment Variables).", 503);
    if (depth > inputs.FREE_DEPTH && !(await guard(request, response, { heavy: true }))) return;
    return send(response, 200, {
      ticket: issue(address, depth),
      address,
      depth,
      expires_in: TICKET_SECONDS,
      limits: {
        free_depth: inputs.FREE_DEPTH,
        deep_scans_per_hour: HEAVY_PER_HOUR,
        identity_batches_per_hour: inputs.identityBatchesPerHour(),
      },
    });
  } catch (error) {
    return fail(response, error);
  }
}
