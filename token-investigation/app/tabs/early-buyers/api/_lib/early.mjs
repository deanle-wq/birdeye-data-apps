// Do the first N buyers still hold? Generalised from TCC Wallet Watch (the early-buyer
// cohort: who bought at launch, how much, and what each wallet holds now), with the
// holder check of TRUMP Dinner Watch (Wallet Balance Change, newest row = balance now).
//   1. start  defi/token_creation_info (or the `from` input)
//   2. buys   defi/v3/token/txs tx_type=buy, read forward in time slices from the start
//             (the endpoint pages newest-first only, so each slice is read whole);
//             EVM fallback: Transfer-log scan through the optional RPC provider
//   3. now    Solana: wallet/v2/balance-change limit 1 per wallet;
//             EVM: balanceOf through the optional RPC provider
import { BirdeyeError, birdeye } from "./birdeye.mjs";
import * as evm from "./providers/evm-rpc.mjs";

export const PAGE = 100;
export const MAX_TX_CALLS = 30; // trade-list pages per check (3,000 buys)
export const FIRST_SLICE_S = 60;
export const MAX_SLICE_S = 3600;
export const MAX_SPAN_S = 7 * 86_400; // "first N wallets" gives up after 7 days of trading
export const MAX_CHECKED = 100; // wallets whose balance is checked
export const HOLD_SHARE = 0.99; // balance ≥ 99% of the early buy: still holds it
export const ADDED_SHARE = 1.01; // balance > 101%: holds more than the early buy
export const EXIT_SHARE = 0.01; // balance < 1%: exited
const BALANCE_GATE = 4; // parallel balance-change calls

const fatal = (error) => [429, 503, 504].includes(error?.status);
const norm = (chain, a) => (chain === "solana" ? String(a || "") : String(a || "").toLowerCase());

function gate(max) {
  let active = 0;
  const queue = [];
  const next = () => { if (active < max && queue.length) { active++; queue.shift()(); } };
  return async (fn) => {
    await new Promise((r) => { queue.push(r); next(); });
    try { return await fn(); } finally { active--; next(); }
  };
}

async function optional(path, params, chain, ctx) {
  ctx.birdeye++;
  try {
    return await birdeye(path, { params, chain });
  } catch (error) {
    if (fatal(error)) throw error;
    return null;
  }
}

export async function windowStart(address, chain, from, ctx) {
  if (from) return { ts: from, source: "input", block: null, tx: null, creator: null };
  const data = await optional("/defi/token_creation_info", { address }, chain, ctx);
  const ts = Number(data?.blockUnixTime);
  if (!ts) throw new BirdeyeError("Birdeye has no creation time for this token. Set a start time with ?from= (unix seconds or an ISO date).", 404);
  return { ts, source: "token_creation_info", block: Number(data.slot) || null, tx: data.txHash || null, creator: data.creator || null };
}

// One trade row → one buy of the token.
export function buyRow(row, address, chain) {
  const token = norm(chain, address);
  const leg = [row.to, row.from].find((l) => l && norm(chain, l.address) === token) || row.to || {};
  const amount = Math.abs(Number(leg.ui_change_amount ?? leg.ui_amount ?? row.volume)) || 0;
  return {
    owner: norm(chain, row.owner),
    ts: Number(row.block_unix_time),
    block: Number(row.block_number) || null,
    tx: row.tx_hash || null,
    li: Number(row.log_index ?? row.ins_index ?? 0),
    amount,
    usd: Number(row.volume_usd) || 0,
    source: row.source || null,
    decimals: leg.decimals ?? null,
  };
}

export async function scanBuys({ address, chain, start, mode, n }, ctx) {
  const end = mode === "minutes" ? start + n * 60 : start + MAX_SPAN_S;
  const seen = new Set();
  const buys = [];
  const owners = new Set();
  let from = start;
  let slice = FIRST_SLICE_S;
  let truncated = false;
  outer: while (from < end) {
    const to = Math.min(end, from + slice);
    const part = [];
    for (let offset = 0; ; offset += PAGE) {
      if (ctx.txCalls >= MAX_TX_CALLS) { truncated = true; break outer; } // the partial slice is dropped
      ctx.txCalls++;
      ctx.birdeye++;
      // after_time one second early so a buy in the very first second is not lost; rows are de-duplicated
      const data = await birdeye("/defi/v3/token/txs", { params: { address, tx_type: "buy", limit: PAGE, offset, after_time: from - 1, before_time: to }, chain });
      const items = Array.isArray(data?.items) ? data.items : [];
      part.push(...items);
      if (items.length < PAGE || data?.has_next === false) break;
    }
    for (const row of part) {
      const buy = buyRow(row, address, chain);
      // One swap can come back twice (seen on Flap, BSC: once under the router's pool, once
      // under "flap", same tx, owner and amount, different log index): count it once.
      const key = `${buy.tx}:${buy.owner}:${buy.amount.toPrecision(12)}`;
      if (!buy.owner || seen.has(key) || buy.ts < start || buy.ts > to) continue;
      seen.add(key);
      buys.push(buy);
      owners.add(buy.owner);
    }
    from = to;
    if (mode === "wallets" && owners.size >= n) break;
    slice = part.length === 0 ? Math.min(slice * 4, MAX_SLICE_S) : part.length > 3 * PAGE ? Math.max(15, Math.floor(slice / 2)) : slice;
  }
  return { buys, scanned_to: Math.min(from, end), end, truncated };
}

// Buys → wallets in order of their first buy. "Bought" sums every buy inside the scanned window.
export function earlyWallets(buys, mode, n) {
  const sorted = [...buys].sort((a, b) => a.ts - b.ts || (a.block ?? 0) - (b.block ?? 0) || a.li - b.li);
  const byOwner = new Map();
  for (const b of sorted) {
    let w = byOwner.get(b.owner);
    if (!w) {
      w = { address: b.owner, first_ts: b.ts, first_tx: b.tx, source: b.source, buys: 0, bought: 0, usd: 0 };
      byOwner.set(b.owner, w);
    }
    w.buys += 1;
    w.bought += b.amount;
    w.usd += b.usd || 0;
  }
  const list = [...byOwner.values()];
  return (mode === "wallets" ? list.slice(0, n) : list).map((w, i) => ({ rank: i + 1, ...w }));
}

export function status(bought, now) {
  if (now === null || now === undefined || !Number.isFinite(now)) return "unknown";
  if (bought <= 0) return now > 0 ? "added" : "exited";
  if (now > bought * ADDED_SHARE) return "added";
  if (now >= bought * HOLD_SHARE) return "holding";
  if (now < bought * EXIT_SHARE) return "exited";
  return "trimmed";
}

// TRUMP Dinner Watch's holder check: Wallet Balance Change for this token, newest first.
async function solanaBalances(address, wallets, decimals, ctx) {
  const run = gate(BALANCE_GATE);
  const out = {};
  let failed = 0;
  await Promise.all(wallets.map((w) => run(async () => {
    ctx.birdeye++;
    try {
      const data = await birdeye("/wallet/v2/balance-change", { params: { address: w, token_address: address, limit: 1, offset: 0 }, chain: "solana" });
      const row = (data?.items || [])[0];
      if (!row) { out[w] = null; return; }
      const dec = Number(row.token_info?.decimals ?? decimals);
      out[w] = Number.isFinite(dec) ? Number(row.post_balance) / 10 ** dec : null;
    } catch (error) {
      if (fatal(error) && error.status !== 429) throw error;
      failed++;
      out[w] = null;
    }
  })));
  return { balances: out, failed };
}

export function summarise(wallets, supply, price) {
  const pctOf = (v) => (supply > 0 ? (v / supply) * 100 : null);
  const known = wallets.filter((w) => w.status !== "unknown");
  const sum = (list, f) => list.reduce((a, w) => a + (f(w) || 0), 0);
  const bought = sum(wallets, (w) => w.bought);
  const boughtKnown = sum(known, (w) => w.bought);
  const kept = sum(known, (w) => Math.min(w.now, w.bought));
  const now = sum(known, (w) => w.now);
  const counts = { added: 0, holding: 0, trimmed: 0, exited: 0, unknown: 0 };
  for (const w of wallets) counts[w.status]++;
  return {
    wallets: wallets.length,
    checked: known.length,
    bought,
    bought_pct: pctOf(bought),
    bought_usd: sum(wallets, (w) => w.usd),
    kept_of_bought_pct: boughtKnown > 0 ? (kept / boughtKnown) * 100 : null,
    now,
    now_pct: known.length ? pctOf(now) : null,
    now_usd: known.length && price ? now * price : null,
    still_holding: counts.added + counts.holding,
    counts,
  };
}

export async function checkEarlyBuyers({ address, chain, mode, n, from }) {
  const ctx = { birdeye: 0, txCalls: 0 };
  const notes = [];
  const overview = (await optional("/defi/token_overview", { address }, chain, ctx)) || {};
  const start = await windowStart(address, chain, from, ctx);
  const decimals = overview.decimals ?? null;

  let scan = await scanBuys({ address, chain, start: start.ts, mode, n }, ctx);
  let buyerSource = "birdeye";
  if (!scan.buys.length && chain !== "solana") {
    const untilTs = mode === "minutes" ? start.ts + n * 60 : start.ts + 3600;
    const rpcBuys = await evm.earlyBuys(chain, address, { fromBlock: start.block, untilTs, decimals });
    if (rpcBuys?.length) {
      scan = { ...scan, buys: rpcBuys, scanned_to: untilTs };
      buyerSource = "rpc";
      notes.push("Birdeye's trade list had no buys in this window; buyers come from the token's Transfer logs (RPC).");
    }
  }
  if (!scan.buys.length) {
    const known = overview.symbol || overview.name;
    throw new BirdeyeError(known
      ? `No buys found in the ${mode === "minutes" ? `first ${n} minutes` : "first 7 days"} after ${new Date(start.ts * 1000).toISOString().replace(".000Z", "Z")}. Try more minutes, or set ?from=.`
      : `Birdeye has no trades for ${address.slice(0, 6)}…${address.slice(-4)} on ${chain}. Check the address and the chain.`, 404);
  }
  if (scan.truncated) notes.push(`Stopped at the ${MAX_TX_CALLS}-page limit of the trade list, at ${new Date(scan.scanned_to * 1000).toISOString().replace(".000Z", " UTC").replace("T", " ")}. Buyers after that are not listed.`);

  let wallets = earlyWallets(scan.buys, mode, n);
  if (mode === "wallets" && wallets.length < n) notes.push(`Only ${wallets.length} buyers found${scan.truncated ? " before the page limit" : " in the first 7 days"}.`);
  const unchecked = Math.max(0, wallets.length - MAX_CHECKED);
  if (unchecked) notes.push(`${unchecked} more buyers in the window; the first ${MAX_CHECKED} are checked and listed.`);
  wallets = wallets.slice(0, MAX_CHECKED);

  let balances = {};
  let balanceSource = null;
  const addrs = wallets.map((w) => w.address);
  const dec = decimals ?? scan.buys.find((b) => b.decimals !== null && b.decimals !== undefined)?.decimals ?? null;
  if (chain === "solana") {
    const res = await solanaBalances(address, addrs, dec, ctx);
    balances = res.balances;
    balanceSource = "birdeye";
    if (res.failed) notes.push(`${res.failed} balance checks failed; those wallets show as unknown.`);
  } else {
    const res = dec === null ? null : await evm.balances(chain, address, addrs, dec);
    if (res) { balances = res; balanceSource = "rpc"; }
    else notes.push(evm.enabled(chain)
      ? "The RPC node did not answer, so balances are unknown. Set a private RPC URL (see .env.example)."
      : "Balances on EVM chains need the RPC provider, which is off (EVM_RPC=0). Buyers are listed without a holder check.");
  }

  const supply = Number(overview.totalSupply ?? overview.supply) || null;
  const price = Number(overview.price) || null;
  const pctOf = (v) => (supply ? (v / supply) * 100 : null);
  const rows = wallets.map((w) => {
    const now = balances[w.address] ?? null;
    return { ...w, bought_pct: pctOf(w.bought), now, now_pct: now === null ? null : pctOf(now), now_usd: now !== null && price ? now * price : null, status: status(w.bought, now) };
  });

  return {
    address,
    chain,
    mode,
    n,
    token: {
      symbol: overview.symbol || null,
      name: overview.name || null,
      logo: /^https?:\/\//i.test(overview.logoURI || "") && !/gmgn\.ai/i.test(overview.logoURI) ? overview.logoURI : null,
      decimals: dec,
      supply,
      price,
      market_cap: Number(overview.marketCap ?? overview.mc) || null,
      liquidity: Number(overview.liquidity) || null,
      holders: Number(overview.holder) || null,
    },
    window: { start: start.ts, start_source: start.source, end: mode === "minutes" ? scan.end : scan.scanned_to, scanned_to: scan.scanned_to, truncated: scan.truncated, creation_tx: start.tx, creator: start.creator },
    buyer_source: buyerSource,
    balance_source: balanceSource,
    summary: summarise(rows, supply, price),
    wallets: rows,
    notes,
    calls: { birdeye: ctx.birdeye },
    captured_at: new Date().toISOString(),
    source: "Birdeye Data",
  };
}
