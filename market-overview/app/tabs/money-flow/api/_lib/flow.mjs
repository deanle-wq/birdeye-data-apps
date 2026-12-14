// The calculations of the four cards, ported from the source's fetch_snapshot.py (same fields, same maths).
// Every function takes a raw Birdeye `data` object and returns what the card draws.

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const orNull = (v) => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * Normalise money-flow rows into { tag: { frame: { buy, sell, net, traderBuy, traderSell, txBuy, txSell } } }.
 * Token Overview returns camelCase (`moneyFlow`), the money-flow endpoint and Trade Data snake_case (`money_flow`).
 * Source: fetch_snapshot.py flow_rows().
 */
export function flowRows(rows, camel = false) {
  const k = (c, s) => (camel ? c : s);
  const out = {};
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || !r.tag || !r.frame) continue;
    const buy = num(r[k("totalValueBuy", "total_value_buy")]);
    const sell = num(r[k("totalValueSell", "total_value_sell")]);
    (out[r.tag] ||= {})[r.frame] = {
      buy,
      sell,
      net: buy - sell,
      traderBuy: num(r[k("traderBuy", "trader_buy")]),
      traderSell: num(r[k("traderSell", "trader_sell")]),
      txBuy: num(r[k("totalTxBuy", "total_tx_buy")]),
      txSell: num(r[k("totalTxSell", "total_tx_sell")]),
    };
  }
  return out;
}

const ZERO = { buy: 0, sell: 0, net: 0, traderBuy: 0, traderSell: 0, txBuy: 0, txSell: 0 };

/** Card 1: POST /defi/v3/token/money-flow, every cohort × every requested frame (zeros where a row is missing). */
export function moneyFlowCard(rows, tags, frames) {
  const flow = flowRows(rows);
  const out = {};
  for (const tag of tags) {
    out[tag] = {};
    for (const frame of frames) out[tag][frame] = flow[tag]?.[frame] || { ...ZERO };
  }
  return { moneyFlow: out, rows: Array.isArray(rows) ? rows.length : 0 };
}

/** Card 2: GET /defi/token_overview?frames=…&includes=money_flow. Source: snap["overview"]. */
export function overviewCard(ov, frames) {
  return {
    price: orNull(ov.price),
    priceChange24h: orNull(ov.priceChange24hPercent),
    marketCap: orNull(ov.marketCap),
    liquidity: orNull(ov.liquidity),
    holders: orNull(ov.holder),
    byFrame: Object.fromEntries(frames.map((f) => [f, { priceChange: orNull(ov[`priceChange${f}Percent`]), volume: orNull(ov[`v${f}USD`]) }])),
    moneyFlow: flowRows(ov.moneyFlow, true),
  };
}

/** Card 3: GET /defi/v3/token/trade-data/single?includes=money_flow, one window (source: 24h). Source: snap["tradeData"]. */
export function tradeCard(td, window) {
  const flow = flowRows(td.money_flow);
  return {
    volumeBuy: orNull(td[`volume_buy_${window}_usd`]),
    volumeSell: orNull(td[`volume_sell_${window}_usd`]),
    uniqueBuyers: orNull(td[`unique_buyer_${window}`]),
    uniqueSellers: orNull(td[`unique_seller_${window}`]),
    uniqueBuyersChange: orNull(td[`unique_buyer_${window}_change_percent`]),
    uniqueSellersChange: orNull(td[`unique_seller_${window}_change_percent`]),
    trades: { buy: orNull(td[`buy_${window}`]), sell: orNull(td[`sell_${window}`]) },
    moneyFlow: Object.fromEntries(Object.entries(flow).filter(([, v]) => v[window]).map(([tag, v]) => [tag, v[window]])),
  };
}

/**
 * Card 4: GET /defi/v3/token/trade-data/multiple?includes=money_flow, one row per token, sorted by smart money net.
 * Tokens without a smart_money row for the window are left out, as in the source; they come back in `skipped`.
 * Source: fetch_snapshot.py main(), the `board` loop.
 */
export function batchBoard(batch, addresses, symbols, window) {
  const board = [];
  const skipped = [];
  for (const address of addresses) {
    const d = batch?.[address] || {};
    const f = flowRows(d.money_flow);
    const sm = f.smart_money?.[window];
    if (!sm) {
      skipped.push({ address, symbol: symbols[address] || null });
      continue;
    }
    const kol = f.kol?.[window] || { buy: 0, net: 0 };
    board.push({
      symbol: symbols[address] || null,
      address,
      volume: orNull(d[`volume_${window}_usd`]),
      volumeBuy: orNull(d[`volume_buy_${window}_usd`]),
      volumeSell: orNull(d[`volume_sell_${window}_usd`]),
      uniqueBuyers: orNull(d[`unique_buyer_${window}`]),
      smartNet: sm.net,
      smartBuy: sm.buy,
      kolNet: kol.net,
      kolBuy: kol.buy,
    });
  }
  board.sort((a, b) => b.smartNet - a.smartNet);
  return { board, skipped };
}

/**
 * Card 5: GET /token/v1/wallet-tags-tracker, hourly buckets per tag. New in this tab (the source listed the endpoint
 * as related reading only). Volumes are gross and leg-based, so a bucket's net is buy - sell. Tags overlap (one wallet
 * can be both smart_trader and kol), so the totals are per tag and never added together.
 */
export function tagsCard(groups, tags, from, to) {
  const series = {};
  const totals = {};
  for (const tag of tags) {
    const rows = (groups?.tags?.[tag] || [])
      .filter((b) => num(b.unix_time) >= from && num(b.unix_time) <= to)
      .map((b) => {
        const buy = num(b.volume_buy_usd);
        const sell = num(b.volume_sell_usd);
        return { t: num(b.unix_time), buy, sell, net: buy - sell, walletsBuy: num(b.wallet_buy_count), walletsSell: num(b.wallet_sell_count) };
      })
      .sort((a, b) => a.t - b.t);
    series[tag] = rows;
    totals[tag] = rows.reduce(
      (s, r) => ({ buy: s.buy + r.buy, sell: s.sell + r.sell, net: s.net + r.net, buckets: s.buckets + 1 }),
      { buy: 0, sell: 0, net: 0, buckets: 0 },
    );
  }
  return { series, totals };
}

/**
 * Card 6: GET /smart-money/v1/token/list. Rows repeat once per trader style even with trader_style=all, so they are
 * folded to one row per token (first row in the sort order, with every style seen). `net_flow` here is the list's own
 * metric and is not the money-flow smart_money net of cards 1-4; the card never shows the two side by side.
 */
export function smartListCard(rows, token) {
  const byToken = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r?.token) continue;
    const seen = byToken.get(r.token);
    if (seen) {
      if (r.trader_style && !seen.styles.includes(r.trader_style)) seen.styles.push(r.trader_style);
      seen.smartTraders = Math.max(seen.smartTraders, num(r.smart_traders_no));
      continue;
    }
    byToken.set(r.token, {
      address: r.token,
      symbol: r.symbol || null,
      name: r.name || null,
      logo: r.logo_uri || null,
      price: orNull(r.price),
      priceChange: orNull(r.price_change_percent),
      marketCap: orNull(r.market_cap),
      liquidity: orNull(r.liquidity),
      netFlow: orNull(r.net_flow),
      volume: orNull(r.volume_usd),
      smartTraders: num(r.smart_traders_no),
      styles: r.trader_style ? [r.trader_style] : [],
    });
  }
  const list = [...byToken.values()];
  const rank = list.findIndex((r) => r.address === token);
  return { list, rank: rank === -1 ? null : rank + 1, rawRows: Array.isArray(rows) ? rows.length : 0 };
}
