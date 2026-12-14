import { guard, HEAVY_PER_HOUR } from "./_lib/guard.mjs";
// Current holdings and net worth of one wallet.
// Solana addresses: Birdeye /wallet/v2/current-net-worth (pages of 100) + /defi/v3/token/meta-data/multiple.
// 0x addresses: no holdings. Birdeye's wallet holdings cover Solana only (BSC, Base and Ethereum answer "not supported").
//
//   GET  /api/portfolio?wallet=<address>   up to 1,000 Solana holdings (10 pages); answered from this server's saved
//                                          answer for the wallet when it has one (kept 15 s; ?refresh=1 does not skip it)
//   POST /api/portfolio {wallet}           the same read, fresh (the page's Refresh numbers button and the drawer's 30 s refresh)
//   POST /api/portfolio {wallet, full: true}
//                                          reads on to Birdeye's 10,000-holding limit (up to 100 pages): the drawer's
//                                          Read all holdings button, a large job limited to HEAVY_LIMIT_PER_HOUR a visitor
import { fail, getOrPost, inputsOf, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import { SOL_LINK_HOLDINGS, SOL_MAX_HOLDINGS, solanaPortfolio } from "./_lib/portfolio.mjs";
import { remember } from "./_lib/memo.mjs";

const SHARED_CACHE = "public, s-maxage=15, stale-while-revalidate=15";
const KEEP_SECONDS = 15;

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!getOrPost(request, response)) return;
  try {
    const run = request.method === "POST";
    const q = inputsOf(request);
    const target = inputs.wallet(q.wallet);
    const full = run && (q.full === true || q.full === "1") && target.kind === "solana";
    if (full && !(await guard(request, response, { heavy: true }))) return;
    const maxHoldings = full ? SOL_MAX_HOLDINGS : SOL_LINK_HOLDINGS;
    const key = JSON.stringify([target.address, maxHoldings]);
    const payload = await remember(key, KEEP_SECONDS, async () => {
      if (target.kind === "solana") {
        const portfolio = await solanaPortfolio(target.address, { maxHoldings });
        return {
          wallet: target.address,
          kind: "solana",
          generated_at: new Date().toISOString(),
          portfolios: { solana: portfolio },
          unavailable: [],
          read_all: portfolio.more_available
            ? `Read ${SOL_LINK_HOLDINGS.toLocaleString("en-US")} holdings, largest first. Reading all of them (up to ${SOL_MAX_HOLDINGS.toLocaleString("en-US")}) is a large job: each visitor can start ${HEAVY_PER_HOUR} an hour.`
            : null,
        };
      }
      return {
        wallet: target.address,
        kind: "evm",
        generated_at: new Date().toISOString(),
        portfolios: {},
        unavailable: [],
        note: "Birdeye's wallet holdings cover Solana wallets only, so this 0x wallet shows no holdings.",
      };
    }, { fresh: run });
    const answered = payload.kind === "solana" || Object.keys(payload.portfolios).length;
    return send(response, 200, payload, run || !answered ? "no-store" : SHARED_CACHE);
  } catch (error) {
    return fail(response, error);
  }
}
