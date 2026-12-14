// Board engine: one launchpad's token list, found the way its config says, with the leaderboard
// fields and sector totals of an earlier Birdeye Data tool (discover, slim_token,
// the `sector` block of main). The B20 vanity filter became the `prefixes` + `type_rules` config.
//
// List kinds:
//   token_list   Birdeye /defi/v3/token/list by 24h volume, kept by address prefix (the source's way)
//   meme_list    Birdeye /defi/v3/token/meme/list filtered by the launchpad's platform id(s)
//   public_list  a small public list from api/_lib/providers/<id>.mjs, priced on Birdeye
//   addresses    a fixed list of token addresses, priced on Birdeye

import { BirdeyeError } from "./birdeye.mjs";

export const LIST_LIMIT = 100; // rows per token/list or meme/list page
export const BATCH = 20; // Birdeye */multiple endpoints take at most 20 addresses
const BATCH_CONCURRENCY = 2;

export const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const finite = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));
const lower = (a) => (String(a || "").startsWith("0x") ? String(a).toLowerCase() : String(a || ""));

/** Prefix match: case-insensitive for 0x addresses, exact for base58. Empty prefix list keeps everything. */
export function matchesPrefix(address, prefixes) {
  if (!prefixes?.length) return true;
  const a = String(address || "");
  return prefixes.some((p) => (p.startsWith("0x") ? a.toLowerCase().startsWith(p.toLowerCase()) : a.startsWith(p)));
}

/** Type label: first matching prefix rule, else the row's own type, else the default. */
export function typeFor(address, rules, own, fallback) {
  const hit = (rules || []).find((r) => matchesPrefix(address, [r.prefix]));
  return hit ? hit.label : own || fallback || null;
}

/** token/list or meme/list row → leaderboard fields (source slim_token). */
export function slimToken(t) {
  const meme = t.meme_info || null;
  return {
    address: t.address,
    symbol: t.symbol ?? null,
    name: t.name ?? null,
    logo_uri: t.logo_uri ?? null,
    price: finite(t.price),
    price_change_1h: finite(t.price_change_1h_percent),
    price_change_4h: finite(t.price_change_4h_percent),
    price_change_24h: finite(t.price_change_24h_percent),
    volume_1h: finite(t.volume_1h_usd),
    volume_4h: finite(t.volume_4h_usd),
    volume_24h: finite(t.volume_24h_usd),
    volume_buy_24h: finite(t.volume_buy_24h_usd),
    volume_sell_24h: finite(t.volume_sell_24h_usd),
    buy_24h: finite(t.buy_24h),
    sell_24h: finite(t.sell_24h),
    trades_24h: finite(t.trade_24h_count),
    unique_wallets_24h: finite(t.unique_wallet_24h),
    liquidity: finite(t.liquidity),
    market_cap: finite(t.market_cap),
    fdv: finite(t.fdv),
    holder: finite(t.holder),
    recent_listing_time: finite(t.recent_listing_time),
    launched_at: finite(meme?.creation_time),
    last_trade_unix_time: finite(t.last_trade_unix_time),
    own_type: meme ? (meme.graduated ? "Graduated" : "Bonding curve") : null,
  };
}

/** market-data/multiple + trade-data/multiple rows → the same fields, for list kinds that start from addresses. */
export function slimFromMultiple(base, m, t) {
  m ||= {};
  t ||= {};
  return {
    address: base.address,
    symbol: base.symbol ?? t.symbol ?? null,
    name: base.name ?? t.name ?? null,
    logo_uri: base.logo_uri ?? null,
    price: finite(m.price ?? t.price),
    price_change_1h: finite(t.price_change_1h_percent),
    price_change_4h: finite(t.price_change_4h_percent),
    price_change_24h: finite(t.price_change_24h_percent),
    volume_1h: finite(t.volume_1h_usd),
    volume_4h: finite(t.volume_4h_usd),
    volume_24h: finite(t.volume_24h_usd),
    volume_buy_24h: finite(t.volume_buy_24h_usd),
    volume_sell_24h: finite(t.volume_sell_24h_usd),
    buy_24h: finite(t.buy_24h),
    sell_24h: finite(t.sell_24h),
    trades_24h: finite(t.trade_24h),
    unique_wallets_24h: finite(t.unique_wallet_24h),
    liquidity: finite(m.liquidity),
    market_cap: finite(m.market_cap),
    fdv: finite(m.fdv),
    holder: finite(m.holder ?? t.holder),
    recent_listing_time: null,
    launched_at: finite(base.launched_at),
    last_trade_unix_time: finite(t.last_trade_unix_time),
    own_type: base.type ?? null,
    covered: Boolean(Object.keys(m).length || Object.keys(t).length),
  };
}

/* ── discovery, one function per list kind; each returns {rows, discovery} ── */

async function fromTokenList(c, birdeye, calls, providers = {}) {
  const found = new Map();
  let pages = 0;
  let stop = "pages";
  for (let page = 0; page < c.pages; page += 1) {
    calls.n += 1;
    const data = await birdeye("/defi/v3/token/list", { sort_by: "volume_24h_usd", sort_type: "desc", offset: page * LIST_LIMIT, limit: LIST_LIMIT }, c.chain);
    const items = data?.items || [];
    pages += 1;
    if (!items.length) { stop = "empty page"; break; }
    for (const t of items) if (matchesPrefix(t.address, c.prefixes) && !found.has(lower(t.address))) found.set(lower(t.address), slimToken(t));
    const pageMin = Math.min(...items.map((t) => num(t.volume_24h_usd)));
    if (page >= 2 && pageMin < c.vol_floor) { stop = `volume floor $${c.vol_floor}`; break; } // source: stop once a page dips below the floor
    // with a membership check, every page is a candidate pool: max_tokens applies after the check
    if (!c.verify && found.size >= c.max_tokens) { stop = "max_tokens"; break; }
  }
  let rows = [...found.values()];
  const discovery = { method: "Birdeye token list by 24h volume, kept by address prefix", pages_scanned: pages, rows_scanned: pages * LIST_LIMIT, stop_reason: stop };
  // optional launchpad membership check on chain (e.g. the Argus portal on Arc): keeps only the launchpad's tokens
  if (c.verify) {
    const verified = await providers[c.verify]?.verify(rows.map((r) => r.address));
    if (!verified) {
      const source = providers[c.verify]?.SOURCE || "the chain's RPC";
      throw new BirdeyeError(`Missing source: ${source} did not answer the ${c.verify} membership check (an on-chain call), so this board cannot tell the launchpad's tokens apart. Try again later or set ARC_RPC_URL to another Arc RPC; presets that read Birdeye's lists alone (b20, stonkfun, uselaunch) still work.`, 502);
    }
    rows = rows.filter((r) => verified.has(lower(r.address)));
    Object.assign(discovery, { method: `Birdeye token list by 24h volume, kept when the ${c.verify} launchpad contract confirms it`, candidates: found.size, verified: rows.length });
  }
  return { rows, discovery };
}

async function fromMemeList(c, birdeye, calls) {
  const found = new Map();
  const per = Math.ceil(c.max_tokens / c.platform_ids.length);
  let pages = 0;
  for (const platformId of c.platform_ids) {
    let got = 0;
    for (let offset = 0; got < per; offset += LIST_LIMIT) {
      calls.n += 1;
      const data = await birdeye("/defi/v3/token/meme/list", { platform_id: platformId, sort_by: "volume_24h_usd", sort_type: "desc", offset, limit: LIST_LIMIT }, c.chain);
      const items = data?.items || [];
      pages += 1;
      for (const t of items) if (!found.has(lower(t.address))) { found.set(lower(t.address), slimToken(t)); got += 1; }
      if (!data?.has_next || items.length < LIST_LIMIT) break;
    }
  }
  return { rows: [...found.values()], discovery: { method: "Birdeye meme list filtered by platform id, by 24h volume", pages_scanned: pages, platform_ids: c.platform_ids.length, stop_reason: "has_next or max_tokens" } };
}

/** Price a list of {address, symbol?, name?, ...} on Birdeye: market-data + trade-data, 20 per call. */
export async function priceList(bases, chain, birdeye, calls) {
  const out = new Map();
  const batches = chunks(bases, BATCH);
  for (let i = 0; i < batches.length; i += BATCH_CONCURRENCY) {
    await Promise.all(batches.slice(i, i + BATCH_CONCURRENCY).map(async (batch) => {
      const list_address = batch.map((b) => b.address).join(",");
      calls.n += 2;
      const [market, trade] = await Promise.all([
        birdeye("/defi/v3/token/market-data/multiple", { list_address }, chain),
        birdeye("/defi/v3/token/trade-data/multiple", { list_address }, chain),
      ]);
      for (const b of batch) out.set(b.address, slimFromMultiple(b, market?.[b.address], trade?.[b.address]));
    }));
  }
  // names for rows the list did not name (the addresses kind): one metadata call per 20
  const unnamed = [...out.values()].filter((r) => !r.symbol);
  for (const batch of chunks(unnamed, BATCH)) {
    calls.n += 1;
    const meta = await birdeye("/defi/v3/token/meta-data/multiple", { list_address: batch.map((r) => r.address).join(",") }, chain).catch(() => null);
    for (const r of batch) {
      const m = meta?.[r.address];
      if (m) Object.assign(r, { symbol: m.symbol ?? null, name: m.name ?? null, logo_uri: r.logo_uri ?? m.logo_uri ?? null });
    }
  }
  return bases.map((b) => out.get(b.address));
}

async function fromPublicList(c, birdeye, calls, providers) {
  const provider = providers[c.provider];
  const list = provider ? await provider.coins() : null;
  if (!list) {
    const source = provider?.SOURCE ? `${c.provider.toUpperCase()}'s public coin list (${provider.SOURCE})` : `The ${c.provider.toUpperCase()} public coin list`;
    throw new BirdeyeError(`Missing source: ${source} did not answer, so this board has no coin list to price. Try again later; presets that read Birdeye's lists alone (b20, stonkfun, uselaunch) still work.`, 502);
  }
  const bases = list.coins.slice(0, c.max_tokens);
  const rows = (await priceList(bases, c.chain, birdeye, calls)).filter((r) => r.covered);
  return { rows, discovery: { method: `${c.provider.toUpperCase()} public coin list, priced on Birdeye`, list_total: list.total, list_seen: list.seen, list_kept: list.coins.length, priced: bases.length, failed_pages: list.failed_pages, stop_reason: list.coins.length > c.max_tokens ? "max_tokens" : "list end" } };
}

async function fromAddresses(c, birdeye, calls) {
  const rows = (await priceList(c.addresses.map((address) => ({ address })), c.chain, birdeye, calls)).filter((r) => r.covered);
  return { rows, discovery: { method: "Fixed address list, priced on Birdeye", addresses: c.addresses.length, stop_reason: "list end" } };
}

/** Source `sector` block. Holder and trader totals are summed per token (a wallet can count twice). */
export function sector(tokens) {
  const total = (field, rows = tokens) => rows.reduce((s, t) => s + num(t[field]), 0);
  const types = {};
  for (const t of tokens) {
    const k = t.type || "—";
    types[k] ||= { count: 0, volume_24h: 0 };
    types[k].count += 1;
    types[k].volume_24h += num(t.volume_24h);
  }
  return {
    token_count: tokens.length,
    total_volume_24h: total("volume_24h"),
    total_liquidity: total("liquidity"),
    total_market_cap: total("market_cap"),
    total_trades_24h: total("trades_24h"),
    total_unique_wallets_24h: total("unique_wallets_24h"),
    total_holders: total("holder"),
    buy_volume_24h: total("volume_buy_24h"),
    sell_volume_24h: total("volume_sell_24h"),
    types,
  };
}

/** Build one board. `birdeye(path, params, chain)` is the client; `providers` maps public-list ids to modules. */
export async function buildBoard(c, birdeye, providers = {}) {
  const calls = { n: 0 };
  const run = { token_list: fromTokenList, meme_list: fromMemeList, public_list: fromPublicList, addresses: fromAddresses }[c.list];
  const { rows, discovery } = await run(c, birdeye, calls, providers);
  const tokens = rows
    .map(({ own_type, covered, ...t }) => ({ ...t, type: typeFor(t.address, c.type_rules, own_type, c.default_type) }))
    .sort((a, b) => num(b.volume_24h) - num(a.volume_24h))
    .slice(0, c.max_tokens);
  return { tokens, sector: sector(tokens), discovery: { ...discovery, birdeye_calls: calls.n, kept: tokens.length } };
}
