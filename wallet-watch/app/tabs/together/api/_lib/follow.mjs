// Follow-through of one buy: who bought the token in the 30 minutes after it, and whether the wallet sold into that buying.
// Engine: an earlier Birdeye Data tool, cut to its on-demand core: readTail() + addTailTrade() (src/server/tail/engine.ts),
// fillForMint() (parse.ts) and toLeadView() / verdictFor() (view.ts). Its always-on poller, lead cooldown and
// Money Flow cohorts are not carried.
import { birdeye } from "./birdeye.mjs";
import { finite, keyOf } from "./trades.mjs";

export const WINDOW_MINUTES = 30;
export const SOLD_AT = 0.7; // sold 70%+ of the position inside the window → "Sold into the buying"
export const TRIM_AT = 0.2; // 20-69% → "Trimmed"
const SLICE_SECONDS = 300; // the window is read in 5-minute slices, oldest first (the endpoint pages newest first)
const SLICE_PAGES = 2; // pages of 100 per slice
const MAX_PAGES = 12; // source MAX_TAIL_PAGES (tail pages; the wallet's own trades are one more call)

export function verdictFor(soldPct) {
  if (soldPct >= SOLD_AT) return "sold";
  if (soldPct >= TRIM_AT) return "trim";
  return "hold";
}

/** One token's side of a swap from the token's trade feed → { owner, side, qty, usd, price, time } or null. */
export function fillForMint(trade, mint) {
  const want = keyOf(mint);
  const leg = [trade?.base, trade?.quote, trade?.from, trade?.to].find((l) => l && keyOf(l.address) === want);
  if (!leg) return null;
  const signed = finite(leg.ui_change_amount) ?? finite(leg.change_amount) ?? 0;
  let side = leg.type_swap === "to" ? "buy" : leg.type_swap === "from" ? "sell" : signed > 0 ? "buy" : signed < 0 ? "sell" : null;
  if (!side && (trade.side === "buy" || trade.side === "sell")) side = trade.side;
  const qty = Math.abs(finite(leg.ui_change_amount) || 0) || Math.abs(finite(leg.ui_amount) || 0);
  if (!side || !(qty > 0)) return null;
  const usd = Math.abs(finite(trade.volume_usd) || 0) || qty * (finite(leg.price) || 0);
  return { owner: keyOf(trade.owner), side, qty, usd, price: usd > 0 ? usd / qty : finite(leg.price), time: Number(trade.block_unix_time || 0), tx: trade.tx_hash || "" };
}

/** Read the token's swaps in [t0, t0 + 30 min] (or up to now) and measure the buying that followed the wallet. */
export async function followThrough({ wallet, token, t0, chain, now = Math.floor(Date.now() / 1000) }) {
  const end = t0 + WINDOW_MINUTES * 60;
  const to = Math.min(now, end);
  const me = keyOf(wallet);
  const seen = new Set();
  const buckets = Array.from({ length: WINDOW_MINUTES }, (_, minute) => ({ minute, buy_usd: 0, sell_usd: 0, buyers: new Set(), sellers: new Set(), leader_sell_usd: 0 }));
  const buyerFirst = new Map();
  const leaderBuys = [];
  const leaderSells = [];
  let pages = 0;
  let truncated = false;
  let tailTrades = 0;

  // The wallet's own trades in the window, in one call filtered by owner: they stay exact even when a busy
  // token's tail read below is capped (the source took them from the wallet's own feed instead).
  const own = await birdeye("/defi/v3/token/txs", {
    address: token, owner: wallet, tx_type: "swap", sort_by: "block_unix_time", sort_type: "desc",
    after_time: t0 - 1, before_time: to, offset: 0, limit: 100,
  }, { chain });
  for (const trade of Array.isArray(own.items) ? own.items : []) {
    const fill = fillForMint(trade, token);
    if (!fill || fill.owner !== me || fill.time < t0 || fill.time > end) continue;
    const id = `${fill.tx}:${fill.owner}:${fill.side}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const minute = Math.min(WINDOW_MINUTES - 1, Math.floor((fill.time - t0) / 60));
    (fill.side === "buy" ? leaderBuys : leaderSells).push({ ...fill, minute });
    if (fill.side === "sell") buckets[minute].leader_sell_usd += fill.usd;
  }

  for (let from = t0 - 1; from < to && pages < MAX_PAGES; from += SLICE_SECONDS) {
    const sliceTo = Math.min(to, from + SLICE_SECONDS);
    let complete = false;
    for (let page = 0; page < SLICE_PAGES && pages < MAX_PAGES; page += 1) {
      const data = await birdeye("/defi/v3/token/txs", {
        address: token, tx_type: "swap", sort_by: "block_unix_time", sort_type: "desc",
        after_time: from, before_time: sliceTo, offset: page * 100, limit: 100,
      }, { chain });
      pages += 1;
      const items = Array.isArray(data.items) ? data.items : [];
      for (const trade of items) {
        const fill = fillForMint(trade, token);
        if (!fill || fill.time < t0 || fill.time > end) continue;
        if (fill.owner === me) continue; // read above
        const id = `${fill.tx}:${fill.owner}:${fill.side}`;
        if (seen.has(id)) continue;
        seen.add(id);
        const minute = Math.min(WINDOW_MINUTES - 1, Math.floor((fill.time - t0) / 60));
        const bucket = buckets[minute];
        tailTrades += 1;
        if (fill.side === "buy") {
          bucket.buy_usd += fill.usd;
          bucket.buyers.add(fill.owner);
          if (!buyerFirst.has(fill.owner) || minute < buyerFirst.get(fill.owner)) buyerFirst.set(fill.owner, minute);
        } else {
          bucket.sell_usd += fill.usd;
          bucket.sellers.add(fill.owner);
        }
      }
      const hasNext = Boolean(data.has_next ?? data.hasNext ?? items.length === 100);
      if (!hasNext || items.length < 100) { complete = true; break; }
    }
    if (!complete) truncated = true; // this slice held more than its page cap: its newest trades are kept
  }

  const buyQty = leaderBuys.reduce((s, f) => s + f.qty, 0);
  let soldQty = 0;
  let exitMinute = null;
  for (const f of [...leaderSells].sort((a, b) => a.time - b.time)) {
    soldQty += f.qty;
    if (exitMinute === null && buyQty > 0 && soldQty / buyQty >= 0.5) exitMinute = f.minute;
  }
  const soldPct = buyQty > 0 ? Math.min(1, soldQty / buyQty) : null;
  const covered = Math.max(1, Math.min(WINDOW_MINUTES, Math.ceil((to - t0) / 60)));
  const shown = buckets.slice(0, covered);
  return {
    t0,
    window_end: end,
    live: now < end,
    minutes_covered: covered,
    found_buy: leaderBuys.length > 0,
    tail: {
      buy_usd: shown.reduce((s, b) => s + b.buy_usd, 0),
      sell_usd: shown.reduce((s, b) => s + b.sell_usd, 0),
      buyers: buyerFirst.size,
      trades: tailTrades,
      truncated,
      pages,
    },
    leader: {
      buy_usd: leaderBuys.reduce((s, f) => s + f.usd, 0),
      sold_usd: leaderSells.reduce((s, f) => s + f.usd, 0),
      sold_pct: soldPct,
      first_sell_minute: leaderSells.length ? Math.min(...leaderSells.map((f) => f.minute)) : null,
      exit_minute: exitMinute,
    },
    // Buyers who came in before the wallet had sold half: the buying it could sell into.
    buyers_before_exit: exitMinute === null ? null : [...buyerFirst.values()].filter((m) => m <= exitMinute).length,
    verdict: soldPct === null ? null : verdictFor(soldPct),
    buckets: shown.map((b) => ({ minute: b.minute, buy_usd: b.buy_usd, sell_usd: b.sell_usd, buyers: b.buyers.size, sellers: b.sellers.size, leader_sell_usd: b.leader_sell_usd })),
  };
}
