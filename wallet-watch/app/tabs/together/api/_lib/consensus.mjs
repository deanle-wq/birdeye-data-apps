// Tokens several wallets bought: who entered first, and how far price ran before each entry.
// Engine: an earlier Birdeye Data tool main() (aggregate by token, entry sequence,
// drift since entry #1, state flags, wallet leaderboard), run live on a typed wallet list instead of the 956-wallet registry.
import { classify, keyOf, tokenInfo, walletSwaps } from "./trades.mjs";

export const CONCURRENCY = 4; // wallets read at once (source: 10 workers behind a rate limiter)
export const MAX_ENRICH = 40; // consensus rows given price, market cap and logo (source: every row)
// State flags, source values.
export const CROWDING_WALLETS = 4; // 4+ wallets entered…
export const CROWDING_HOURS = 1; // …inside one hour
export const EXTENDED_PCT = 100; // price 100%+ above entry #1
export const HANDOFF_MIN_WALLETS = 3; // early half sold while the later half still holds

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Every wallet's swaps since `after`; a wallet that fails is reported, not dropped silently. */
export async function readWallets(wallets, evmChain, after) {
  return mapLimit(wallets, CONCURRENCY, async (wallet) => {
    const chain = wallet.kind === "solana" ? "solana" : evmChain;
    try {
      const { items, calls, truncated } = await walletSwaps(wallet.address, chain, after);
      return { wallet, chain, ok: true, items, calls, truncated };
    } catch (error) {
      return { wallet, chain, ok: false, items: [], calls: 1, truncated: false, error };
    }
  });
}

/** Classified trades grouped by token, plus per-wallet totals. */
export function aggregate(results, minUsd) {
  const tokens = new Map();
  const stats = new Map();
  for (const r of results) {
    const st = { buys: 0, sells: 0, buy_usd: 0, sell_usd: 0, tokens: new Set() };
    stats.set(keyOf(r.wallet.address), st);
    if (!r.ok) continue;
    for (const tx of r.items) {
      const hit = classify(tx, r.chain, minUsd);
      if (!hit) continue;
      const key = `${r.chain}:${keyOf(hit.token.address)}`;
      let tok = tokens.get(key);
      if (!tok) {
        tok = { key, chain: r.chain, address: hit.token.address, symbol: hit.token.symbol, events: [], buyers: new Set(), sellers: new Set() };
        tokens.set(key, tok);
      }
      const who = keyOf(r.wallet.address);
      tok.events.push({ ts: hit.ts, wallet: who, side: hit.side, usd: hit.usd, price: hit.price, qty: hit.qty, tx: hit.tx });
      (hit.side === "buy" ? tok.buyers : tok.sellers).add(who);
      st.tokens.add(key);
      if (hit.side === "buy") { st.buys += 1; st.buy_usd += hit.usd; } else { st.sells += 1; st.sell_usd += hit.usd; }
    }
  }
  return { tokens, stats };
}

const round = (n, d = 2) => (Number.isFinite(n) ? Number(n.toFixed(d)) : null);

/** One consensus row: entry sequence, spread, drift since entry #1, state flags. `extra` holds price now etc. */
export function scoreToken(tok, byAddress, extra = {}) {
  const events = [...tok.events].sort((a, b) => a.ts - b.ts);
  const buys = events.filter((e) => e.side === "buy");
  const sells = events.filter((e) => e.side === "sell");
  const seq = [];
  const seen = new Set();
  for (const e of buys) {
    if (seen.has(e.wallet)) continue;
    seen.add(e.wallet);
    const w = byAddress.get(e.wallet) || {};
    const mine = buys.filter((b) => b.wallet === e.wallet);
    seq.push({
      address: w.address || e.wallet,
      label: w.label || "",
      ts: e.ts,
      price: e.price,
      usd: round(mine.reduce((s, b) => s + b.usd, 0)),
      qty: mine.reduce((s, b) => s + b.qty, 0),
      exited: tok.sellers.has(e.wallet),
    });
  }
  const first = seq[0];
  const last = seq[seq.length - 1];
  for (const s of seq) {
    s.minutes_after_first = round((s.ts - first.ts) / 60, 1);
    // How far price had run before this entry: this wallet's entry price against entry #1.
    s.ran_before_entry_pct = first.price > 0 && s.price > 0 ? round((s.price / first.price - 1) * 100) : null;
  }
  const spreadH = round((last.ts - first.ts) / 3600);
  const priceNow = extra.price ?? null;
  const drift = first.price > 0 && priceNow > 0 ? round((priceNow / first.price - 1) * 100) : null;
  const buyUsd = buys.reduce((s, e) => s + e.usd, 0);
  const sellUsd = sells.reduce((s, e) => s + e.usd, 0);
  const half = Math.max(1, Math.floor(seq.length / 2));
  const earlyExiting = seq.slice(0, half).filter((s) => s.exited).length;
  const lateHolding = seq.slice(half).filter((s) => !s.exited).length;
  const flags = {
    handoff_observed: earlyExiting >= 1 && lateHolding >= 1 && seq.length >= HANDOFF_MIN_WALLETS,
    extended: drift !== null && drift >= EXTENDED_PCT,
    crowding: seq.length >= CROWDING_WALLETS && spreadH <= CROWDING_HOURS,
    cohort_net_negative: buyUsd - sellUsd < 0,
  };
  const state = flags.handoff_observed ? "handoff_observed" : flags.extended ? "extended" : flags.crowding ? "crowding" : "forming";
  return {
    chain: tok.chain,
    address: tok.address,
    symbol: extra.symbol || tok.symbol,
    name: extra.name || null,
    logo: extra.logo || null,
    wallet_count: tok.buyers.size,
    buy_usd: round(buyUsd),
    sell_usd: round(sellUsd),
    net_usd: round(buyUsd - sellUsd),
    trade_count: events.length,
    first_entry_ts: first.ts,
    last_entry_ts: last.ts,
    entry_spread_hours: spreadH,
    first_entry_price: first.price,
    price_now: priceNow,
    price_drift_pct: drift,
    market_cap: extra.market_cap ?? null,
    liquidity: extra.liquidity ?? null,
    exited_count: seq.filter((s) => s.exited).length,
    state,
    flags,
    sequence: seq,
  };
}

export async function together({ wallets, evmChain, hours, minUsd, minWallets, now = Math.floor(Date.now() / 1000) }) {
  const after = now - hours * 3600;
  const results = await readWallets(wallets, evmChain, after);
  const okCount = results.filter((r) => r.ok).length;
  if (!okCount) throw results[0].error; // nothing answered: surface the reason (missing key, rate limit, …)

  const byAddress = new Map(wallets.map((w) => [keyOf(w.address), w]));
  const { tokens, stats } = aggregate(results, minUsd);
  const consensus = [...tokens.values()]
    .filter((t) => t.buyers.size >= minWallets)
    .sort((a, b) => b.buyers.size - a.buyers.size || b.events.length - a.events.length);

  const focus = consensus.slice(0, MAX_ENRICH);
  let marketMissing = false;
  const infoByKey = new Map();
  for (const chain of new Set(focus.map((t) => t.chain))) {
    const { info, failed } = await tokenInfo(chain, focus.filter((t) => t.chain === chain).map((t) => t.address));
    marketMissing ||= failed;
    for (const [address, row] of info) infoByKey.set(`${chain}:${address}`, row);
  }
  const rows = consensus.map((t) => scoreToken(t, byAddress, infoByKey.get(t.key) || {}));
  rows.sort((a, b) => b.wallet_count - a.wallet_count || b.buy_usd - a.buy_usd);

  const drifts = rows.map((r) => r.price_drift_pct).filter((d) => d !== null).sort((a, b) => a - b);
  const firstMover = new Map();
  const appearances = new Map();
  for (const r of rows) {
    r.sequence.forEach((s, i) => {
      const k = keyOf(s.address);
      appearances.set(k, (appearances.get(k) || 0) + 1);
      if (i === 0) firstMover.set(k, (firstMover.get(k) || 0) + 1);
    });
  }
  const walletRows = results.map((r) => {
    const k = keyOf(r.wallet.address);
    const st = stats.get(k);
    return {
      address: r.wallet.address,
      label: r.wallet.label,
      chain: r.chain,
      status: r.ok ? "ok" : "failed",
      error: r.ok ? null : String(r.error?.message || r.error),
      swaps_read: r.items.length,
      truncated: r.truncated,
      buys: st.buys,
      sells: st.sells,
      buy_usd: round(st.buy_usd),
      sell_usd: round(st.sell_usd),
      distinct_tokens: st.tokens.size,
      together_count: appearances.get(k) || 0,
      first_mover_count: firstMover.get(k) || 0,
    };
  });
  const truncated = results.filter((r) => r.ok && r.truncated).length;
  const active = results.filter((r) => r.ok && r.items.length).length;
  const factCoverage = okCount / results.length;
  const historyFactor = truncated ? Math.max(0.5, 1 - truncated / Math.max(1, active)) : 1;
  return {
    window: { hours, from: after, to: now },
    coverage: {
      wallets_queried: results.length,
      wallets_ok: okCount,
      wallets_active: active,
      wallets_truncated: truncated,
      calls: results.reduce((s, r) => s + r.calls, 0),
      complete: okCount === results.length && !truncated,
      market_unavailable: marketMissing,
      enriched: focus.length,
    },
    confidence: { value: round(factCoverage * historyFactor), meaning: "evidence completeness, not predictive certainty" },
    totals: {
      tokens_touched: tokens.size,
      together_tokens: rows.length,
      median_drift_pct: drifts.length ? drifts[Math.floor(drifts.length / 2)] : null,
      handoff_count: rows.filter((r) => r.flags.handoff_observed).length,
      crowding_count: rows.filter((r) => r.flags.crowding).length,
      extended_count: rows.filter((r) => r.flags.extended).length,
      forming_count: rows.filter((r) => r.state === "forming").length,
    },
    consensus: rows,
    wallets: walletRows.sort((a, b) => b.together_count - a.together_count || b.first_mover_count - a.first_mover_count),
  };
}
