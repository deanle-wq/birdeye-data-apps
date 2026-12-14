// Top traders of a token, each with its PnL on that token.
// Engine: an earlier Birdeye Data tool (server.js:53-91 pages top_traders by 10,
// app.js:221-262 adds PnL from /wallet/v2/pnl/multiple). The single-wallet lookup is
// laptop-pnl's api/wallet.mjs, moved from /wallet/v2/pnl to /wallet/v2/pnl/multiple.
import { birdeye } from "./birdeye.mjs";
import { PAGE, PNL_BATCH } from "./inputs.mjs";

const num = (value) => {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

// Solana addresses are case-sensitive; EVM addresses come back checksummed or lowercase.
const keyOf = (wallet, chainId) => (chainId === "solana" ? wallet : String(wallet).toLowerCase());

export function pickPnl(record) {
  if (!record || typeof record !== "object") return null;
  const p = record.pnl || {};
  const flow = record.cashflow_usd || {};
  const counts = record.counts || {};
  return {
    realized: num(p.realized_profit_usd),
    unrealized: num(p.unrealized_usd),
    total: num(p.total_usd),
    total_percent: num(p.total_percent),
    invested: num(flow.total_invested),
    sold: num(flow.total_sold),
    trades: num(counts.total_trade),
    buys: num(counts.total_buy),
    sells: num(counts.total_sell),
    avg_buy: num(record.pricing?.avg_buy_cost),
    price: num(record.pricing?.current_price),
  };
}

export function pickTrader(item) {
  return {
    wallet: item.owner,
    tags: Array.isArray(item.tags) ? item.tags : [],
    trades: num(item.trade),
    buys: num(item.tradeBuy),
    sells: num(item.tradeSell),
    volume_usd: num(item.volumeUsd),
    window_pnl: num(item.totalPnl),
    window_realized: num(item.realizedPnl),
    window_unrealized: num(item.unrealizedPnl),
    pnl: null,
  };
}

async function inPool(tasks, size) {
  const results = new Array(tasks.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, tasks.length) }, async () => {
    while (next < tasks.length) {
      const i = next++;
      results[i] = await tasks[i]();
    }
  }));
  return results;
}

// One /wallet/v2/pnl/multiple call for up to 50 wallets → { token, records: Map(key → record) }.
export async function pnlFor(tokenAddress, wallets, chainId) {
  const data = await birdeye("/wallet/v2/pnl/multiple", { chain: chainId, params: { token_address: tokenAddress, wallets: wallets.join(",") } });
  const records = new Map(Object.entries(data?.data || {}).map(([wallet, record]) => [keyOf(wallet, chainId), record]));
  return { token: data?.token_metadata || null, records };
}

export async function fetchTopTraders(address, chainId, opts) {
  const offsets = Array.from({ length: opts.limit / PAGE }, (_, i) => i * PAGE);
  // Three pages at a time: the key is shared, and a 429 is retried by the client.
  const pages = await inPool(offsets.map((offset) => () => birdeye("/defi/v2/tokens/top_traders", {
    chain: chainId,
    params: { address, time_frame: opts.time_frame, sort_by: opts.sort_by, sort_type: opts.sort_type, offset, limit: PAGE },
  })), 3);
  const seen = new Set();
  const traders = [];
  for (const page of pages) {
    for (const item of page?.items || []) {
      if (!item?.owner || seen.has(keyOf(item.owner, chainId))) continue;
      seen.add(keyOf(item.owner, chainId));
      traders.push(pickTrader(item));
    }
  }

  let token = null;
  let pnlNote = null;
  if (traders.length) {
    try {
      const batches = [];
      for (let i = 0; i < traders.length; i += PNL_BATCH) batches.push(traders.slice(i, i + PNL_BATCH).map((t) => t.wallet));
      const results = await inPool(batches.map((wallets) => () => pnlFor(address, wallets, chainId)), 2);
      for (const result of results) {
        token = token || result.token;
        for (const t of traders) if (!t.pnl && result.records.has(keyOf(t.wallet, chainId))) t.pnl = pickPnl(result.records.get(keyOf(t.wallet, chainId)));
      }
    } catch (error) {
      pnlNote = `Token PnL per wallet is unavailable: ${error.message} The window PnL from the top traders list is still shown.`;
    }
  }
  return {
    address,
    chain: chainId,
    ...opts,
    token: token ? { name: token.name || null, symbol: token.symbol || null, logo: token.logo || null } : null,
    traders,
    pnl_note: pnlNote,
    as_of: new Date().toISOString(),
  };
}

export async function fetchWallet(address, chainId, wallet) {
  const { token, records } = await pnlFor(address, [wallet], chainId);
  return {
    address,
    chain: chainId,
    wallet,
    token: token ? { name: token.name || null, symbol: token.symbol || null, logo: token.logo || null } : null,
    pnl: pickPnl(records.get(keyOf(wallet, chainId))),
    as_of: new Date().toISOString(),
  };
}
