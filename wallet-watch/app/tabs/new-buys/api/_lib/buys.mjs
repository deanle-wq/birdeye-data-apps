// New buys of one wallet: its swaps in the window, one row per token it bought, newest first.
// Source: fomo-wallet-intelligence activityBuys() (latest distinct buys, 6 per wallet) + enrichBuyMarketData()
// (/defi/v3/token/market-data/multiple), with its third-party activity feed replaced by Birdeye /trader/txs/seek_by_time.
import { classify, keyOf, tokenInfo, walletSwaps } from "./trades.mjs";

/** Group classified trades by token: buys open or add to a row, sells in the window are counted against it. */
export function groupBuys(trades) {
  const rows = new Map();
  for (const trade of [...trades].sort((a, b) => a.ts - b.ts)) {
    const key = keyOf(trade.token.address);
    let row = rows.get(key);
    if (trade.side === "sell") {
      if (row) { row.sells += 1; row.sell_usd += trade.usd; row.sell_qty += trade.qty; }
      continue;
    }
    if (!row) {
      row = {
        address: trade.token.address, symbol: trade.token.symbol,
        first_buy_at: trade.ts, last_buy_at: trade.ts, buys: 0, buy_usd: 0, buy_qty: 0,
        entry_price: trade.price, last_buy_price: trade.price, last_tx: trade.tx,
        sells: 0, sell_usd: 0, sell_qty: 0,
      };
      rows.set(key, row);
    }
    row.buys += 1;
    row.buy_usd += trade.usd;
    row.buy_qty += trade.qty;
    row.last_buy_at = trade.ts;
    row.last_buy_price = trade.price ?? row.last_buy_price;
    row.last_tx = trade.tx || row.last_tx;
  }
  return [...rows.values()].sort((a, b) => b.last_buy_at - a.last_buy_at);
}

export async function walletBuys({ address, chain, hours, minUsd, perWallet, now = Math.floor(Date.now() / 1000) }) {
  const after = now - hours * 3600;
  // Newest first: when a busy wallet overflows the page cap, the oldest swaps of the window are the ones left out.
  const { items, calls, truncated } = await walletSwaps(address, chain, after, { newestFirst: true, now });
  const trades = items.map((tx) => classify(tx, chain, minUsd)).filter(Boolean);
  const grouped = groupBuys(trades);
  const buys = grouped.slice(0, perWallet);
  const { info, failed } = buys.length ? await tokenInfo(chain, buys.map((b) => b.address)) : { info: new Map(), failed: false };
  for (const row of buys) {
    const extra = info.get(keyOf(row.address)) || {};
    row.symbol = extra.symbol || row.symbol;
    row.name = extra.name || null;
    row.logo = extra.logo || null;
    row.price_now = extra.price ?? null;
    row.market_cap = extra.market_cap ?? null;
    row.liquidity = extra.liquidity ?? null;
    row.change_since_entry_pct = row.entry_price > 0 && row.price_now > 0 ? (row.price_now / row.entry_price - 1) * 100 : null;
    row.sold_pct = row.buy_qty > 0 ? Math.min(1, row.sell_qty / row.buy_qty) : null;
  }
  return {
    window: { hours, from: after, to: now },
    swaps_read: items.length,
    trades_classified: trades.length,
    tokens_bought: grouped.length,
    truncated,
    calls,
    market_unavailable: failed,
    buys,
  };
}
