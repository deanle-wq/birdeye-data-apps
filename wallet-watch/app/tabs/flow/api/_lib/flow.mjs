// Wallet Flow engine: every transfer out of (and/or into) one Solana wallet over a window, counted by
// hour and by token, the largest transfers, the top counterparties, and an optional clock to one destination.
//
// Reading and counting are binance-withdrawal-watch's (api/_lib/withdrawals.mjs): Birdeye /wallet/v2/transfer
// with `flow` set, read in time windows because the endpoint ignores `offset`, a full window split until each
// read fits; one row per transfer, valued at transfer time; moves to the wallet's own entity (Birdeye
// /identity/v1/multiple; the source's "entity Binance") kept apart. The clock is pumpfun-sol-clock's (api/_lib/clock.mjs): transfers to the
// destination grouped into batches, time since the last one, gaps, and the balance waiting in the wallet.
import { birdeye } from "./birdeye.mjs";

const PAGE = 100; // /wallet/v2/transfer returns at most 100 rows and ignores offset
const MAX_SPAN = 29 * 86_400; // first reads are at most 29 days wide
const CONCURRENCY = 3;
const ROWS_PER_PIECE = 60; // a full window is cut into pieces expected to hold about this many rows
const LARGEST = 10;
const TOP_COUNTERPARTIES = 10;
const LABEL_MAX = 200; // counterparties labelled per request, largest USD first
const SENDING_WINDOW = 3 * 3600; // clock says "sending" while the last transfer is this recent
export const MAX_CALLS = Math.max(10, Number(process.env.FLOW_MAX_CALLS) || 80);
export const SOL_NATIVE = "So11111111111111111111111111111111111111111";
export const WSOL = "So11111111111111111111111111111111111111112";

export function finite(value) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/* ── reading ── */

/** Cut a full window [a, b] into pieces sized from the page's own density; newest piece first. */
export function splitWindow([a, b], rows) {
  const times = rows.map((r) => finite(r.unix_time)).filter((t) => t !== null);
  const seen = times.length ? Math.max(1, Math.max(...times) - Math.min(...times) + 1) : b - a + 1;
  const expected = (rows.length / seen) * (b - a + 1);
  const n = Math.min(b - a + 1, 32, Math.max(2, Math.ceil(expected / ROWS_PER_PIECE)));
  const size = (b - a + 1) / n;
  const pieces = [];
  for (let i = 0; i < n; i += 1) {
    const lo = a + Math.floor(i * size);
    const hi = i === n - 1 ? b : a + Math.floor((i + 1) * size) - 1;
    if (hi >= lo) pieces.push([lo, hi]);
  }
  return pieces.reverse();
}

async function birdeyeWindow(wallet, flow, [from, to]) {
  const data = await birdeye("/wallet/v2/transfer", {}, { method: "POST", chain: "solana", body: { wallet, flow, limit: PAGE, time_from: from, time_to: to } });
  return Array.isArray(data) ? data : data?.items || [];
}

/**
 * Transfers of one direction between two unix seconds (both inclusive), newest windows first, within a call budget.
 * Counted coverage is contiguous from `to` back to `covered_from`: a window that failed or was not read
 * (budget spent) stops the coverage there, and rows older than it are dropped instead of half-counted.
 */
export async function readFlow(wallet, flow, from, to, budget, read = birdeyeWindow) {
  let pending = [];
  for (let hi = to; hi >= from; hi -= MAX_SPAN) pending.push([Math.max(from, hi - MAX_SPAN + 1), hi]);
  const done = [];
  const failed = [];
  let calls = 0;
  let overflow = 0;
  let softError = null;
  while (pending.length && calls < budget) {
    const batch = pending.splice(0, Math.min(CONCURRENCY, budget - calls));
    calls += batch.length;
    const results = await Promise.all(batch.map(async (w) => {
      try {
        return { w, rows: await read(wallet, flow, w) };
      } catch (error) {
        return { w, error };
      }
    }));
    const more = [];
    for (const r of results) {
      if (r.error) {
        if (![429, 504].includes(r.error.status)) throw r.error; // key missing or rejected, bad request: say so
        softError ??= r.error.message;
        failed.push(r.w);
      } else if (r.rows.length < PAGE) done.push(r);
      else if (r.w[0] >= r.w[1]) { done.push(r); overflow += 1; } // more than 100 in one second: the rest is unreadable
      else more.push(...splitWindow(r.w, r.rows));
    }
    pending = [...more, ...pending].sort((x, y) => y[1] - x[1]);
    if (failed.length) {
      const stop = Math.max(...failed.map((w) => w[1]));
      pending = pending.filter((w) => w[0] > stop); // older windows would not be counted anyway
    }
  }
  const open = [...pending, ...failed];
  const coveredFrom = open.length ? Math.max(...open.map((w) => w[1])) + 1 : from;
  if (coveredFrom > to && softError) {
    const error = new Error(`Birdeye did not answer for the newest window: ${softError}`);
    error.status = 429;
    throw error;
  }
  return {
    rows: done.filter((r) => r.w[0] >= coveredFrom).flatMap((r) => r.rows),
    coveredFrom,
    calls,
    overflow,
    budgetSpent: pending.length > 0,
    softError,
  };
}

/* ── counting ── */

const isSol = (mint) => mint === SOL_NATIVE || mint === WSOL;
export const tokenMatches = (filter, mint) => !filter || (filter === "SOL" ? isSol(mint) : mint === filter);

/** One Birdeye transfer row → { t, flow, mint, …, counterparty }, or null when it is not this wallet's. */
export function normalize(row, wallet) {
  const flow = row.flow === "out" && row.from_address === wallet ? "out" : row.flow === "in" && row.to_address === wallet ? "in" : null;
  const t = finite(row.unix_time);
  if (!flow || t === null) return null;
  const info = row.token_info || {};
  const decimals = finite(info.decimals) ?? 0;
  return {
    t,
    flow,
    mint: row.token_address,
    symbol: info.symbol || null,
    name: info.name || null,
    logo: info.logo_uri || null,
    decimals,
    amount: finite(row.ui_amount) ?? (finite(row.amount) ?? 0) / 10 ** decimals,
    usd: finite(row.value),
    price: finite(row.price),
    counterparty: flow === "out" ? row.to_address : row.from_address,
    tx: row.tx_hash || null,
  };
}

const side = () => ({ transfers: 0, amount: 0, usd: 0, unpriced: 0 });

/** Counts by bucket, token, counterparty; largest transfers; moves to the wallet's own entity kept apart. */
export function tally(transfers, { from, to, coveredFrom, bucket, labels = {}, excludeEntity = null }) {
  const first = Math.floor(from / bucket) * bucket;
  const buckets = Array.from({ length: Math.floor(to / bucket) - Math.floor(from / bucket) + 1 }, (_, i) => ({
    t: first + i * bucket, out: 0, out_usd: 0, in: 0, in_usd: 0, counted: first + (i + 1) * bucket - 1 >= coveredFrom,
  }));
  const tokens = {};
  const parties = {};
  const largest = [];
  const internal = { transfers: 0, usd: 0, entity: excludeEntity };
  const skip = excludeEntity ? excludeEntity.toLowerCase() : null;
  const totals = { out: side(), in: side() };
  for (const x of transfers) {
    const id = labels[x.counterparty] || null;
    if (skip && id?.entity && id.entity.toLowerCase() === skip) {
      internal.transfers += 1;
      internal.usd += x.usd ?? 0;
      continue;
    }
    const usd = x.usd ?? 0;
    const tok = (tokens[x.mint] ??= { mint: x.mint, symbol: x.symbol, name: x.name, logo: x.logo, out: side(), in: side(), last: null });
    for (const s of [tok[x.flow], totals[x.flow]]) {
      s.transfers += 1;
      s.amount += x.amount;
      s.usd += usd;
      if (x.usd === null) s.unpriced += 1;
    }
    tok.last = Math.max(tok.last || 0, x.t);
    const b = buckets[Math.floor((x.t - first) / bucket)];
    if (b) { b[x.flow] += 1; b[`${x.flow}_usd`] += usd; }
    const p = (parties[`${x.flow}|${x.counterparty}`] ??= { address: x.counterparty, flow: x.flow, transfers: 0, usd: 0, last: 0 });
    p.transfers += 1;
    p.usd += usd;
    p.last = Math.max(p.last, x.t);
    if (x.usd !== null && (largest.length < LARGEST || x.usd > largest.at(-1).usd)) {
      largest.push({ t: x.t, flow: x.flow, mint: x.mint, symbol: x.symbol, amount: x.amount, usd: x.usd, counterparty: x.counterparty, tx: x.tx });
      largest.sort((a, b) => b.usd - a.usd).splice(LARGEST);
    }
  }
  const label = (address) => labels[address] ? { label: labels[address].label, entity: labels[address].entity } : { label: null, entity: null };
  const tokenRows = Object.values(tokens).sort((a, b) => b.out.usd + b.in.usd - (a.out.usd + a.in.usd) || b.out.transfers + b.in.transfers - (a.out.transfers + a.in.transfers));
  const allUsd = totals.out.usd + totals.in.usd;
  for (const r of tokenRows) r.share_pct = allUsd ? round(((r.out.usd + r.in.usd) / allUsd) * 100, 1) : null;
  const hours = Math.max(1 / 60, (to - coveredFrom + 1) / 3600);
  const busiest = buckets.reduce((best, b) => (b.out + b.in > (best ? best.out + best.in : 0) ? b : best), null);
  return {
    totals: {
      out: { transfers: totals.out.transfers, usd: round(totals.out.usd, 0), unpriced: totals.out.unpriced, tokens: tokenRows.filter((r) => r.out.transfers).length },
      in: { transfers: totals.in.transfers, usd: round(totals.in.usd, 0), unpriced: totals.in.unpriced, tokens: tokenRows.filter((r) => r.in.transfers).length },
      per_hour: { out: round(totals.out.transfers / hours, 1), in: round(totals.in.transfers / hours, 1), out_usd: round(totals.out.usd / hours, 0), in_usd: round(totals.in.usd / hours, 0) },
      internal: { ...internal, usd: round(internal.usd, 0) },
      busiest: busiest && busiest.out + busiest.in ? { ...busiest, out_usd: round(busiest.out_usd, 0), in_usd: round(busiest.in_usd, 0) } : null,
      counted_hours: round(hours, 2),
    },
    series: buckets.map((b) => ({ ...b, out_usd: round(b.out_usd, 0), in_usd: round(b.in_usd, 0) })),
    tokens: tokenRows,
    largest: largest.map((w) => ({ ...w, ...label(w.counterparty) })),
    counterparties: Object.values(parties).sort((a, b) => b.usd - a.usd).slice(0, TOP_COUNTERPARTIES).map((p) => ({ ...p, usd: round(p.usd, 0), ...label(p.address) })),
  };
}

/* ── clock ── */

export function destinationMatcher(destination, labels) {
  if (destination.kind === "address") return (address) => address === destination.value;
  const needle = destination.value.toLowerCase();
  return (address) => {
    const id = labels[address];
    return Boolean(id) && [id.entity, id.label].some((s) => s && String(s).toLowerCase().includes(needle));
  };
}

/** Transfers out to the destination, grouped into batches closer than `gapSeconds`; time since the last one. */
export function buildClock(transfers, { destination, labels, token, gapSeconds, now }) {
  const hits = transfers.filter((x) => x.flow === "out" && destinationMatcher(destination, labels)(x.counterparty));
  // one token, so amounts add up: the filter's, else the token sent to the destination for the most USD
  let clockToken = token;
  if (!clockToken) {
    const byMint = {};
    for (const x of hits) byMint[isSol(x.mint) ? "SOL" : x.mint] = (byMint[isSol(x.mint) ? "SOL" : x.mint] || 0) + (x.usd ?? 0) + 1e-9;
    clockToken = Object.entries(byMint).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  }
  const rows = hits.filter((x) => clockToken && tokenMatches(clockToken, x.mint)).sort((a, b) => a.t - b.t);
  const groups = [];
  for (const r of rows) {
    const last = groups.at(-1);
    if (last && r.t - last.end < gapSeconds) { last.end = r.t; last.rows.push(r); } else groups.push({ start: r.t, end: r.t, rows: [r] });
  }
  const batches = groups.map((g, i) => {
    const prev = groups[i - 1];
    return {
      i: i + 1,
      start: g.start,
      end: g.end,
      minutes: Math.round((g.end - g.start) / 60),
      transfers: g.rows.length,
      amount: round(g.rows.reduce((s, r) => s + r.amount, 0), 4),
      usd: round(g.rows.reduce((s, r) => s + (r.usd ?? 0), 0), 0),
      gap_days: prev ? round((g.start - prev.start) / 86_400, 2) : null,
      to: [...new Set(g.rows.map((r) => r.counterparty))],
    };
  });
  const last = batches.at(-1) || null;
  const lastRow = rows.at(-1) || null;
  const gaps = batches.map((b) => b.gap_days).filter((g) => g !== null);
  const lastGap = gaps.at(-1) ?? null;
  const med = median(gaps.slice(-10));
  const sinceStart = last ? now - last.start : null;
  const status = !last ? "none" : now - lastRow.t < SENDING_WINDOW ? "sending" : lastGap && sinceStart >= lastGap * 86_400 - 12 * 3600 ? "due" : "waiting";
  const sample = rows.find((r) => r.symbol) || hits.find((x) => tokenMatches(clockToken, x.mint)) || null;
  return {
    destination: destination.value,
    destination_kind: destination.kind,
    token: clockToken ? { filter: clockToken, mint: clockToken === "SOL" ? SOL_NATIVE : clockToken, symbol: clockToken === "SOL" ? "SOL" : sample?.symbol || null, decimals: clockToken === "SOL" ? 9 : sample?.decimals ?? null } : null,
    status,
    last_transfer_at: lastRow?.t ?? null,
    since_last_s: lastRow ? now - lastRow.t : null,
    since_start_s: sinceStart,
    last_batch: last,
    last_gap_days: lastGap,
    median10_gap_days: med !== null ? round(med, 2) : null,
    next_if_last_gap: last && lastGap ? Math.round(last.start + lastGap * 86_400) : null,
    next_if_median: last && med ? Math.round(last.start + med * 86_400) : null,
    totals: { batches: batches.length, transfers: rows.length, amount: round(rows.reduce((s, r) => s + r.amount, 0), 4), usd: round(rows.reduce((s, r) => s + (r.usd ?? 0), 0), 0) },
    batches: [...batches].reverse().slice(0, 20),
    waiting: null,
  };
}

/** Balance of the clock's token still in the wallet: Birdeye balance-change (latest post balance); native SOL from RPC when it answers. */
async function balanceNow(wallet, mint, decimals) {
  const data = await birdeye("/wallet/v2/balance-change", { address: wallet, token_address: mint, limit: 1 }, { chain: "solana" });
  const it = data?.items?.[0];
  if (!it) return { amount: 0, at: null };
  const d = finite(it.decimals) ?? finite(it.token_info?.decimals) ?? decimals ?? 0;
  return { amount: Number(it.post_balance) / 10 ** d, at: finite(it.block_unix_time) };
}

async function readWaiting(wallet, token) {
  if (!token || token.decimals === null) return null;
  const price = await birdeye("/defi/price", { address: token.filter === "SOL" ? WSOL : token.mint }, { chain: "solana" }).then((d) => finite(d?.value), () => null);
  if (token.filter === "SOL") {
    const [native, wrapped] = await Promise.all([
      balanceNow(wallet, SOL_NATIVE, 9).catch(() => null),
      balanceNow(wallet, WSOL, 9).catch(() => null),
    ]);
    const nativeAmount = native?.amount ?? null;
    if (nativeAmount === null && !wrapped) return null;
    const amount = (nativeAmount ?? 0) + (wrapped?.amount ?? 0);
    return { amount: round(amount, 4), native: nativeAmount === null ? null : round(nativeAmount, 4), wrapped: wrapped ? round(wrapped.amount, 4) : null, usd: price ? round(amount * price, 0) : null, price, native_source: "birdeye" };
  }
  const bal = await balanceNow(wallet, token.mint, token.decimals).catch(() => null);
  if (!bal) return null;
  return { amount: round(bal.amount, 4), native: null, wrapped: null, usd: price ? round(bal.amount * price, 0) : null, price, native_source: null, changed_at: bal.at };
}

/* ── labels ── */

async function identities(addresses) {
  const labels = {};
  let ok = true;
  for (let i = 0; i < addresses.length; i += 100) {
    const chunk = addresses.slice(i, i + 100);
    const data = await birdeye("/identity/v1/multiple", {}, { method: "POST", chain: "solana", body: { addresses: chunk } }).catch(() => null);
    if (!data) { ok = false; break; }
    for (const a of chunk) {
      const x = data[a];
      labels[a] = x ? { entity: x.entity || null, label: x.label || x.name || x.entity || null, category: x.category || null } : null;
    }
  }
  return { labels, ok };
}

/* ── the page payload ── */

export async function walletFlow({ wallet, direction, token, destination, hours, gapHours, exclude = null }, { now = Math.floor(Date.now() / 1000), read } = {}) {
  const to = now;
  const from = now - hours * 3600 + 1;
  const flows = direction === "both" ? ["out", "in"] : [direction];
  const budget = Math.floor(MAX_CALLS / flows.length);
  const reads = await Promise.all(flows.map((f) => readFlow(wallet, f, from, to, budget, read)));
  const coveredFrom = Math.max(...reads.map((r) => r.coveredFrom));
  const transfers = reads
    .flatMap((r) => r.rows)
    .map((row) => normalize(row, wallet))
    .filter((x) => x && x.t >= coveredFrom && x.t <= to && tokenMatches(token, x.mint));

  // labels: the wallet itself, then counterparties by USD (enough to find the destination by name)
  const byParty = {};
  for (const x of transfers) byParty[x.counterparty] = (byParty[x.counterparty] || 0) + (x.usd ?? 0) + 1e-9;
  const parties = Object.entries(byParty).sort((a, b) => b[1] - a[1]).map(([a]) => a).filter((a) => a && a !== wallet).slice(0, LABEL_MAX - 1);
  const { labels, ok: labelsOk } = await identities([wallet, ...parties]);
  const self = labels[wallet] || null;

  const bucket = hours <= 72 ? 3600 : 86_400;
  const counted = tally(transfers, { from, to, coveredFrom, bucket, labels, excludeEntity: exclude });
  let clock = null;
  if (destination) {
    clock = buildClock(transfers, { destination, labels, token, gapSeconds: gapHours * 3600, now });
    clock.waiting = await readWaiting(wallet, clock.token).catch(() => null);
  }
  return {
    wallet,
    identity: self,
    inputs: { direction, token, destination: destination?.value || null, hours, gap_hours: gapHours, exclude },
    window: { from, to, covered_from: coveredFrom, complete: coveredFrom <= from, bucket_seconds: bucket },
    ...counted,
    clock,
    meta: {
      calls: reads.reduce((n, r) => n + r.calls, 0),
      call_budget: MAX_CALLS,
      budget_spent: reads.some((r) => r.budgetSpent),
      overflow_seconds: reads.reduce((n, r) => n + r.overflow, 0),
      partial_reason: reads.find((r) => r.softError)?.softError || null,
      labels_ok: labelsOk,
      labelled: Object.values(labels).filter(Boolean).length,
    },
  };
}
