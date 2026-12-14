import { guard } from "./_lib/guard.mjs";
// GET /api/follow?wallet=<address>&token=<address>&t0=<unix seconds>&evm_chain=bsc
// → the 30 minutes after one buy: other wallets' buying per minute, and how much of the position the wallet sold into it.
// Birdeye: /defi/v3/token/txs, once filtered by owner (the wallet's own trades) and in 5-minute slices for everyone else (up to 12 pages).
import { fail, onlyGet, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import { followThrough } from "./_lib/follow.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGet(request, response)) return;
  try {
    const q = request.query;
    const target = inputs.wallet(q.wallet);
    const token = inputs.token(q.token, target.kind);
    const t0 = inputs.buyTime(q.t0);
    const chain = target.kind === "solana" ? "solana" : inputs.evmChain(q.evm_chain);
    const result = await followThrough({ wallet: target.address, token, t0, chain });
    // A closed window never changes: cache it longer than an open one.
    const cache = result.live ? "public, s-maxage=20, stale-while-revalidate=20" : "public, s-maxage=3600, stale-while-revalidate=600";
    return send(response, 200, { wallet: target.address, token, chain, generated_at: new Date().toISOString(), ...result }, cache);
  } catch (error) {
    return fail(response, error);
  }
}
