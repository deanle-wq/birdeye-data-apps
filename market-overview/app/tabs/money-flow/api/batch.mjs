import { guard } from "./_lib/guard.mjs";
// GET /api/batch?tokens=<mint>[,<mint>…][&chain=solana][&window=24h]
// Card 4 · Trade Data (Multiple) + Money Flow: the card 3 columns for up to 20 tokens in one call,
// from GET /defi/v3/token/trade-data/multiple?includes=money_flow. Symbols come from /defi/v3/token/meta-data/multiple.
import { BirdeyeError, birdeye } from "./_lib/birdeye.mjs";
import { batchBoard } from "./_lib/flow.mjs";
import { allow, cacheHeader, fail, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";

/** Symbol per address. The source hardcoded them; a failed lookup only costs the labels. */
async function symbols(addresses, chain) {
  try {
    const data = await birdeye("/defi/v3/token/meta-data/multiple", { chain, params: { list_address: addresses.join(",") } });
    return Object.fromEntries(Object.entries(data || {}).filter(([, m]) => m?.symbol).map(([address, m]) => [address, m.symbol]));
  } catch (error) {
    if (error.status === 503) throw error;
    return {};
  }
}

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!allow(request, response, ["GET", "HEAD", "POST"])) return;
  try {
    const chain = inputs.chain(request.query.chain);
    const addresses = inputs.tokens(request.query.tokens ?? request.query.token);
    const window = inputs.window(request.query.window);
    const [batch, names] = await Promise.all([
      birdeye("/defi/v3/token/trade-data/multiple", { chain, params: { list_address: addresses.join(","), includes: "money_flow" } }),
      symbols(addresses, chain),
    ]);
    if (!batch || !Object.keys(batch).length) {
      throw new BirdeyeError(`Birdeye has no trade data for ${addresses.length === 1 ? "this token" : "these tokens"}. Check the addresses.`, 404);
    }
    const { board, skipped } = batchBoard(batch, addresses, names, window);
    return send(response, 200, {
      card: "batch",
      chain,
      tokens: addresses,
      window,
      board,
      skipped,
      max_per_call: inputs.MAX_BATCH,
      captured_at: new Date().toISOString(),
      source: "GET /defi/v3/token/trade-data/multiple?includes=money_flow",
    }, cacheHeader(request));
  } catch (error) {
    return fail(response, error);
  }
}
