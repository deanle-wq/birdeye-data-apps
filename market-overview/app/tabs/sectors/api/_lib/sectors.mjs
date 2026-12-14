// Board calculations. The source (solana-privacy-analytics) showed fixed numbers and one live SOL call; the
// rows here are built from Birdeye's batch endpoints, and the V/L churn flag comes from the top-volume skill.

export const BATCH = 20; // trade-data/multiple and market-data/multiple take 20 addresses per call
export const CHURN_VL = 200; // 24h volume above 200x liquidity is churn, not tradable demand
export const MIN_LIQUIDITY = 1; // below $1 the volume has no pool behind it

export const num = (v) => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
export const keyOf = (address, chain) => (chain === "solana" ? address : String(address).toLowerCase());

export function chunks(list, size = BATCH) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** A map keyed by address (lower-cased off Solana) from one or more batch `data` objects. */
export function byAddress(objects, chain) {
  const map = new Map();
  for (const data of objects) {
    for (const [address, value] of Object.entries(data || {})) if (value) map.set(keyOf(address, chain), value);
  }
  return map;
}

function flags(row) {
  const out = [];
  if (row.volume_24h && (row.liquidity === null || row.liquidity < MIN_LIQUIDITY)) out.push("no-pool");
  else if (row.v_to_l !== null && row.v_to_l > CHURN_VL) out.push("churn");
  return out;
}

function finish(row) {
  // as the top-volume skill: no ratio when liquidity is under $1 (dust or unindexed)
  row.v_to_l = row.volume_24h !== null && row.liquidity !== null && row.liquidity >= MIN_LIQUIDITY ? row.volume_24h / row.liquidity : null;
  row.flags = flags(row);
  return row;
}

/** One row from /defi/v3/token/list (top-volume mode). */
export function rowFromList(t) {
  return finish({
    address: t.address,
    symbol: t.symbol ?? null,
    name: t.name ?? null,
    logo: t.logo_uri ?? null,
    price: num(t.price),
    price_change_24h: num(t.price_change_24h_percent),
    volume_24h: num(t.volume_24h_usd),
    liquidity: num(t.liquidity),
    market_cap: num(t.market_cap),
    trades_24h: num(t.trade_24h_count),
    wallets_24h: num(t.unique_wallet_24h),
  });
}

/** One row from the three batch reads (list mode). Returns null when Birdeye knows nothing about the address. */
export function rowFromBatch(address, trade, market, meta) {
  if (!trade && !market) return null;
  return finish({
    address,
    symbol: meta?.symbol ?? null,
    name: meta?.name ?? null,
    logo: meta?.logo_uri ?? null,
    price: num(trade?.price ?? market?.price),
    price_change_24h: num(trade?.price_change_24h_percent),
    volume_24h: num(trade?.volume_24h_usd),
    liquidity: num(market?.liquidity),
    market_cap: num(market?.market_cap),
    trades_24h: num(trade?.trade_24h),
    wallets_24h: num(trade?.unique_wallet_24h),
  });
}

/** Attach DefiLlama revenue to the rows whose address a protocol names; protocols without a row are kept apart. */
export function attachRevenue(rows, protocols, chain) {
  for (const row of rows) row.revenue = null;
  if (!protocols) return { unmatched: [] };
  const index = new Map(rows.map((r) => [keyOf(r.address, chain), r]));
  const unmatched = [];
  for (const p of protocols) {
    const row = p.token_address ? index.get(keyOf(p.token_address, chain)) : null;
    if (!row || p.error) { unmatched.push(p); continue; }
    const r = (row.revenue ||= { protocols: [], total24h: 0, total7d: 0, total30d: 0 });
    r.protocols.push(p.name || p.slug);
    r.total24h += p.total24h || 0;
    r.total7d += p.total7d || 0;
    r.total30d += p.total30d || 0;
  }
  return { unmatched };
}

/** Board totals; flagged rows (churn, no pool) are listed but left out of the sums. */
export function totals(rows, protocols) {
  const clean = rows.filter((r) => !r.flags.length);
  const sum = (list, key) => list.reduce((s, r) => s + (r[key] || 0), 0);
  const tracked = (protocols || []).filter((p) => !p.error);
  return {
    tokens: rows.length,
    counted: clean.length,
    flagged: rows.length - clean.length,
    volume_24h: sum(clean, "volume_24h"),
    market_cap: sum(clean, "market_cap"),
    liquidity: sum(clean, "liquidity"),
    revenue_24h: protocols ? tracked.reduce((s, p) => s + (p.total24h || 0), 0) : null,
    revenue_30d: protocols ? tracked.reduce((s, p) => s + (p.total30d || 0), 0) : null,
  };
}
