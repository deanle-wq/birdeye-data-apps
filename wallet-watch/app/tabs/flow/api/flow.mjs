import { guard, HEAVY_PER_HOUR } from "./_lib/guard.mjs";
// Transfers of one wallet over the window from Birdeye POST /wallet/v2/transfer (read in windows), counted by
// hour (or day) and token, the largest ones, top counterparties labelled by POST /identity/v1/multiple, and,
// with a destination, the clock: batches to it, time since the last, and the balance waiting
// (GET /wallet/v2/balance-change, GET /defi/price; native SOL from a Solana RPC node when it answers).
//
// A flow read is a large job (up to FLOW_MAX_CALLS transfer reads, default 80, and 2 label lookups), so:
//   GET  /api/flow?preset=<id>                      a preset (fixed inputs), run when this server has no saved answer
//   GET  /api/flow?wallet=…&direction=…&hours=…     the saved answer for these inputs (kept 5 minutes after a run);
//                                                   otherwise 409 { needs_run: true }: a link alone does not start a read
//   POST /api/flow  {wallet, direction, token, hours, destination, gap, exclude}   (Content-Type: application/json)
//                                                   runs it: the page's Load flow and Refresh buttons; HEAVY_LIMIT_PER_HOUR a visitor
import { fail, getOrPost, inputsOf, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import { MAX_CALLS, walletFlow } from "./_lib/flow.mjs";
import { BirdeyeError, hasKey } from "./_lib/birdeye.mjs";
import { preset as readPreset } from "./_lib/presets.mjs";
import { remember, saved } from "./_lib/memo.mjs";

const SHARED_CACHE = "public, s-maxage=60, stale-while-revalidate=60";
const KEEP_SECONDS = 300;

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!getOrPost(request, response)) return;
  try {
    const run = request.method === "POST";
    const raw = inputsOf(request);
    const preset = !run && raw.preset ? readPreset(raw.preset) : null;
    const query = inputs.all(preset ? preset.inputs : raw);
    if (!hasKey()) throw new BirdeyeError("BIRDEYE_API_KEY is not set on the server: put it in app/.env for a local run, or in the Vercel project's Environment Variables.", 503);
    const key = JSON.stringify(query);
    if (!run && !preset) {
      const hit = saved(key);
      if (hit) return send(response, 200, { ...hit, saved: true }, SHARED_CACHE);
      return send(response, 409, {
        needs_run: true,
        error: `Press Load flow to read this wallet. A flow read is a large job (up to ${MAX_CALLS} Birdeye transfer reads and 2 label lookups), so opening a link does not start one; each visitor can start ${HEAVY_PER_HOUR} an hour.`,
      });
    }
    if (run && !(await guard(request, response, { heavy: true }))) return;
    const payload = await remember(key, KEEP_SECONDS, async () => ({ ...(await walletFlow(query)), generated_at: new Date().toISOString() }), { fresh: run });
    return send(response, 200, payload, run ? "no-store" : SHARED_CACHE);
  } catch (error) {
    return fail(response, error);
  }
}
