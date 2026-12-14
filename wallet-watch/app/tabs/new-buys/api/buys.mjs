import { guard } from "./_lib/guard.mjs";
// GET /api/buys?wallet=<address>&hours=24&min_usd=10&per_wallet=6&evm_chain=bsc
// → the tokens one wallet bought in the window, newest first, with price now, market cap and liquidity.
// Birdeye: /trader/txs/seek_by_time (1-5 pages), /defi/v3/token/market-data/multiple, /defi/v3/token/meta-data/multiple.
// One wallet per request, at most 5 pages of trades: a bounded read. The page reads a list (20 wallets at most)
// one request per wallet. A GET is answered from this server's saved answer for the same inputs when it has one
// (kept 30 s; extra parameters such as ?refresh=1 do not skip it), else read. POST with the same inputs as a JSON
// body (the page's Refresh button) reads fresh.
import { fail, getOrPost, inputsOf, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import { walletBuys } from "./_lib/buys.mjs";
import { remember } from "./_lib/memo.mjs";

const SHARED_CACHE = "public, s-maxage=30, stale-while-revalidate=30";
const KEEP_SECONDS = 30;

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!getOrPost(request, response)) return;
  try {
    const run = request.method === "POST";
    const q = inputsOf(request);
    const target = inputs.wallet(q.wallet);
    const evm = inputs.evmChain(q.evm_chain);
    const chain = target.kind === "solana" ? "solana" : evm;
    const settings = {
      hours: inputs.number("hours", q.hours),
      minUsd: inputs.number("min_usd", q.min_usd),
      perWallet: inputs.number("per_wallet", q.per_wallet),
    };
    const key = JSON.stringify([target.address.toLowerCase(), chain, settings]);
    const payload = await remember(key, KEEP_SECONDS, async () => ({
      wallet: target.address,
      kind: target.kind,
      chain,
      generated_at: new Date().toISOString(),
      ...(await walletBuys({ address: target.address, chain, ...settings })),
    }), { fresh: run });
    return send(response, 200, payload, run ? "no-store" : SHARED_CACHE);
  } catch (error) {
    return fail(response, error);
  }
}
