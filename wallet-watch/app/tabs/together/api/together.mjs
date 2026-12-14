import { guard, HEAVY_PER_HOUR } from "./_lib/guard.mjs";
// Tokens bought by 2+ of the wallets in the window: who entered first, how far price ran before each entry, state flags.
// Birdeye: /trader/txs/seek_by_time (1-5 pages per wallet), /defi/v3/token/market-data/multiple, /defi/v3/token/meta-data/multiple.
//
// A list read is a wide job (up to 20 wallets x 5 pages, then prices for the top 40 tokens), so:
//   GET  /api/together?preset=<id>                                   a preset (fixed list), run when this server has no saved answer
//   GET  /api/together?wallets=Alice:<address>,<address>&hours=48&min_usd=50&min_wallets=2&evm_chain=bsc
//                                                                    the saved answer for these inputs (kept 5 minutes after a run);
//                                                                    otherwise 409 { needs_run: true }: a link alone does not start a read
//   POST /api/together {wallets, hours, min_usd, min_wallets, evm_chain}   (Content-Type: application/json)
//                                                                    runs it: the page's Find shared buys and Refresh buttons;
//                                                                    HEAVY_LIMIT_PER_HOUR a visitor
import { fail, getOrPost, inputsOf, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import { together } from "./_lib/consensus.mjs";
import { MAX_PAGES } from "./_lib/trades.mjs";
import { BirdeyeError, hasKey } from "./_lib/birdeye.mjs";
import { preset as readPreset } from "./_lib/presets.mjs";
import { remember, saved } from "./_lib/memo.mjs";

const SHARED_CACHE = "public, s-maxage=60, stale-while-revalidate=60";
const KEEP_SECONDS = 300;

/** A preset's wallets ([{label, address}]) in the ?wallets= text format. */
const listText = (wallets) => wallets.map((w) => (w.label ? `${String(w.label).replace(/[,:]/g, " ")}:${w.address}` : w.address)).join(",");

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!getOrPost(request, response)) return;
  try {
    const run = request.method === "POST";
    const raw = inputsOf(request);
    const preset = !run && raw.preset ? readPreset(raw.preset) : null;
    const q = preset ? { ...preset.inputs, wallets: listText(preset.inputs.wallets) } : raw;
    const wallets = inputs.walletList(Array.isArray(q.wallets) ? listText(q.wallets) : q.wallets);
    const settings = {
      evmChain: inputs.evmChain(q.evm_chain),
      hours: inputs.number("hours", q.hours),
      minUsd: inputs.number("min_usd", q.min_usd),
      minWallets: inputs.number("min_wallets", q.min_wallets),
    };
    if (settings.minWallets > wallets.length) {
      throw new inputs.InputError(`Minimum wallets (${settings.minWallets}) is more than the ${wallets.length} wallets in the list.`);
    }
    if (!hasKey()) throw new BirdeyeError("BIRDEYE_API_KEY is not set on the server: put it in app/.env for a local run, or in the Vercel project's Environment Variables.", 503);
    const key = JSON.stringify({ wallets: wallets.map((w) => [w.label, w.address]), settings });
    if (!run && !preset) {
      const hit = saved(key);
      if (hit) return send(response, 200, { ...hit, saved: true }, SHARED_CACHE);
      return send(response, 409, {
        needs_run: true,
        error: `Press Find shared buys to read these ${wallets.length} wallets. A list read is a wide job (up to ${MAX_PAGES} pages of trades per wallet, ${inputs.MAX_WALLETS} wallets at most), so opening a link does not start one; each visitor can start ${HEAVY_PER_HOUR} an hour.`,
      });
    }
    if (run && !(await guard(request, response, { heavy: true }))) return;
    const payload = await remember(key, KEEP_SECONDS, async () => ({
      generated_at: new Date().toISOString(),
      settings: { hours: settings.hours, min_usd: settings.minUsd, min_wallets: settings.minWallets, evm_chain: settings.evmChain },
      ...(await together({ wallets, ...settings })),
    }), { fresh: run });
    return send(response, 200, payload, run ? "no-store" : SHARED_CACHE);
  } catch (error) {
    return fail(response, error);
  }
}
