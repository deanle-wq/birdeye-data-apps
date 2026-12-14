// Swap rows in the shape /trader/txs/seek_by_time returns (trimmed to the fields the engine reads).
export const WALLET = "6FYwko4PVrbTuVaPyqcD8e6gquvx5yXnEBjvUMcfKv9b";
export const MINT = "Ge87EtsjwRQbHaqQmKRno69RFTwh9bfSsm99XNxTpump";
const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const OTHER = "6aPXErchjfESVWejxNu4JWM4xdzCMSwooXtgZDrR4rtR";

const leg = (address, symbol, side, qty, price) => ({ address, symbol, type_swap: side, ui_change_amount: side === "to" ? qty : -qty, ui_amount: qty, price });

export function swap({ ts, side, usd, qty = 1000, price = 0.01, tx, mint = MINT, quote = SOL }) {
  const token = leg(mint, "JIM", side === "buy" ? "to" : "from", qty, price);
  const paid = leg(quote, quote === SOL ? "SOL" : "USDC", side === "buy" ? "from" : "to", usd / 150, 150);
  return { base: token, quote: paid, volume_usd: usd, block_unix_time: ts, tx_hash: tx || `tx${ts}${side}`, owner: WALLET };
}

export function tokenToToken(ts) {
  return { base: leg(MINT, "JIM", "to", 10, 1), quote: leg(OTHER, "TERM", "from", 10, 1), volume_usd: 500, block_unix_time: ts, tx_hash: `t2t${ts}`, owner: WALLET };
}

export { SOL, USDC };

/** A fetch stand-in that answers Birdeye paths from a table. */
export function fakeFetch(routes) {
  const calls = [];
  const fn = async (url) => {
    const u = new URL(url);
    calls.push(u.pathname + u.search);
    const route = routes[u.pathname];
    const data = typeof route === "function" ? route(u) : route;
    if (data === undefined) return new Response(JSON.stringify({ success: false, message: "not mocked" }), { status: 404 });
    return new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { "content-type": "application/json" } });
  };
  fn.calls = calls;
  return fn;
}
