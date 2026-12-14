// Screener engine: universe → Birdeye market rows → quality gates → market-cap tiers → ranking.
// Ported from an earlier Birdeye Data tool (marketFacts, enrichMarket,
// qualityModel, tierFor, rank). The gate thresholds and tier bounds are inputs (`s`); the score
// weights stay as in the source. The score ranks observable activity; it is not a safety audit.
import { BirdeyeError } from "./birdeye.mjs";

const PAGE = 100; // token/list page
const BATCH = 20; // Birdeye */multiple endpoints take at most 20 addresses
const BATCH_CONCURRENCY = 3;

const finite = (v) => (v === null || v === undefined || v === "" || typeof v === "boolean" || !Number.isFinite(Number(v)) ? null : Number(v));
const int = (v) => (finite(v) === null ? null : Math.trunc(finite(v)));
const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));
const usd = (n) => (n >= 1e9 ? `$${n / 1e9}B` : n >= 1e6 ? `$${n / 1e6}M` : n >= 1e3 ? `$${n / 1e3}K` : `$${n}`);

/** token/list row → screener fields. Launch time = Birdeye's first listing time. */
export function fromList(t) {
  return {
    address: t.address, symbol: t.symbol ?? null, name: t.name ?? null, logo_uri: t.logo_uri ?? null,
    launched_at: int(t.recent_listing_time), type: null,
    price: finite(t.price), market_cap: finite(t.market_cap), liquidity: finite(t.liquidity), holder: int(t.holder),
    unique_wallets_24h: int(t.unique_wallet_24h), volume_1h: finite(t.volume_1h_usd), volume_24h: finite(t.volume_24h_usd),
    trades_24h: int(t.trade_24h_count), price_change_24h: finite(t.price_change_24h_percent), last_trade_unix_time: int(t.last_trade_unix_time),
  };
}

/** Source marketFacts(): market-data + trade-data rows for one address, merged onto the list row. */
export function fromMultiple(base, m, t) {
  if (!m && !t) return null;
  m ||= {};
  t ||= {};
  return {
    ...base,
    price: finite(m.price ?? t.price), market_cap: finite(m.market_cap), liquidity: finite(m.liquidity), holder: int(m.holder ?? t.holder),
    unique_wallets_24h: int(t.unique_wallet_24h), volume_1h: finite(t.volume_1h_usd), volume_24h: finite(t.volume_24h_usd),
    trades_24h: int(t.trade_24h), price_change_24h: finite(t.price_change_24h_percent), last_trade_unix_time: int(t.last_trade_unix_time),
  };
}

/** Source qualityModel(), thresholds from `s`. `route` is checked only when the universe supplies one (OTC). */
export function qualityModel(coin, nowSec, s) {
  const holders = coin.holder ?? 0;
  const traders = coin.unique_wallets_24h ?? 0;
  const volume = coin.volume_24h ?? 0;
  const age = coin.launched_at ? (nowSec - coin.launched_at) / 3600 : null;
  const sinceTrade = coin.last_trade_unix_time ? (nowSec - coin.last_trade_unix_time) / 3600 : null;
  const symbol = String(coin.symbol || "").trim();
  const identity = Boolean(symbol && String(coin.name || "").trim() && symbol.length <= 20 && (coin.route === undefined || coin.route));
  const marketData = coin.price !== null && coin.price !== undefined && coin.market_cap !== null && coin.market_cap !== undefined;

  let score = 0;
  score += identity ? 10 : 0;
  score += marketData ? 10 : 0;
  score += Math.min(25, 7.5 * Math.log10(Math.max(holders, 1)));
  if (sinceTrade !== null) score += sinceTrade <= 1 ? 20 : sinceTrade <= 6 ? 14 : sinceTrade <= 24 ? 6 : 0;
  score += Math.min(20, 6.5 * Math.log10(Math.max(traders, 1)));
  score += Math.min(15, 3 * Math.log10(Math.max(volume, 1)));
  score = Number(Math.min(100, score).toFixed(1));

  const fresh = age !== null && age <= s.fresh_hours;
  const checks = {
    identity_complete: identity,
    market_data: marketData,
    recent_trade: sinceTrade !== null && sinceTrade <= (fresh ? s.fresh_trade_hours : s.trade_hours),
    holder_floor: holders >= (fresh ? s.fresh_min_holders : s.min_holders),
    holder_sanity: holders <= s.max_holders,
    active_traders: traders >= (fresh ? s.fresh_min_traders : s.min_traders),
    market_cap_floor: (coin.market_cap ?? 0) >= s.floor,
  };
  const reasons = [`${holders.toLocaleString("en-US")} holders`, `${traders.toLocaleString("en-US")} traders 24h`];
  if (sinceTrade !== null) reasons.push(sinceTrade <= 1 ? "Traded this hour" : `Last trade ${Math.round(sinceTrade)}h ago`);
  if (fresh) reasons.push(`Launched ${Math.max(1, Math.round(age))}h ago`);
  return { score, status: Object.values(checks).every(Boolean) ? "Qualified" : "Watch", checks, reasons, fresh };
}

/** Source tierFor(), bounds from `s`. */
export function tierFor(marketCap, s) {
  if (marketCap === null || marketCap === undefined) return null;
  if (marketCap >= s.large) return "large";
  if (marketCap >= s.mid) return "mid";
  if (marketCap >= s.floor) return "emerging";
  return null;
}

export function tierDefs(s) {
  return {
    fresh: { label: `Fresh · <${s.fresh_hours}h`, range: `Launched in the last ${s.fresh_hours} hours, market cap ≥ ${usd(s.floor)}` },
    large: { label: `${usd(s.large)}+`, range: `Market cap ≥ ${usd(s.large)}` },
    mid: { label: `${usd(s.mid)}–${usd(s.large)}`, range: `${usd(s.mid)} ≤ market cap < ${usd(s.large)}` },
    emerging: { label: `${usd(s.floor)}–${usd(s.mid)}`, range: `${usd(s.floor)} ≤ market cap < ${usd(s.mid)}` },
  };
}

/** Source rank(): top `s.top` qualified per tier, by score then market cap. */
export function rank(coins, s) {
  const byScore = (a, b) => b.quality.score - a.quality.score || (b.market_cap ?? 0) - (a.market_cap ?? 0);
  return Object.fromEntries(Object.entries(tierDefs(s)).map(([key, def]) => {
    const observed = coins.filter((c) => (key === "fresh" ? c.quality.fresh && c.tier : c.tier === key));
    const qualified = observed.filter((c) => c.quality.status === "Qualified").sort(byScore);
    return [key, { ...def, observed: observed.length, qualified: qualified.length, tokens: qualified.slice(0, s.top) }];
  }));
}

/* ── universes ── */
async function birdeyeUniverse(s, birdeye, calls) {
  const rows = new Map();
  let pages = 0;
  for (let page = 0; page < s.pages; page += 1) {
    calls.n += 1;
    const data = await birdeye("/defi/v3/token/list", { sort_by: s.sort, sort_type: "desc", min_market_cap: s.floor, min_trade_24h_count: 1, offset: page * PAGE, limit: PAGE }, s.chain);
    const items = data?.items || [];
    pages += 1;
    for (const t of items) if (t?.address && !rows.has(t.address)) rows.set(t.address, fromList(t));
    if (!data?.has_next || items.length < PAGE) break;
  }
  return { coins: [...rows.values()], universe: { source: "Birdeye token list", rule: `top ${pages * PAGE} by ${s.sort.replace(/_/g, " ")}, market cap ≥ ${usd(s.floor)}, ≥ 1 trade in 24h`, seen: rows.size } };
}

async function otcUniverse(s, birdeye, calls, providers) {
  const list = await providers.otc?.coins();
  if (!list) throw new BirdeyeError(`Missing source: OTC's public coin list (${providers.otc?.SOURCE || "otcdesks.cash"}) did not answer, so the otc universe has nothing to screen. Try again later, or pick the Birdeye token list universe, which does not need it.`, 502);
  const out = [];
  const batches = chunks(list.coins, BATCH);
  for (let i = 0; i < batches.length; i += BATCH_CONCURRENCY) {
    await Promise.all(batches.slice(i, i + BATCH_CONCURRENCY).map(async (batch) => {
      const list_address = batch.map((c) => c.address).join(",");
      calls.n += 2;
      const [market, trade] = await Promise.all([
        birdeye("/defi/v3/token/market-data/multiple", { list_address }, s.chain),
        birdeye("/defi/v3/token/trade-data/multiple", { list_address }, s.chain),
      ]);
      for (const c of batch) {
        const row = fromMultiple({ address: c.address, symbol: c.symbol, name: c.name, logo_uri: c.logo_uri, launched_at: c.launched_at, type: c.type, route: c.route }, market?.[c.address], trade?.[c.address]);
        if (row) out.push(row);
      }
    }));
  }
  return { coins: out, universe: { source: "OTC public coin list", rule: "OTC top 120 by 24h volume, top 60 by market cap and 120 newest; under $5K market cap and $2K volume on OTC's own figures skipped", list_total: list.total, seen: list.seen, kept: list.coins.length, failed_pages: list.failed_pages } };
}

/** Run one screen. `birdeye(path, params, chain)` is the client; `providers` maps provider ids to modules. */
export async function runScreen(s, birdeye, providers = {}, nowSec = Math.floor(Date.now() / 1000)) {
  const calls = { n: 0 };
  const { coins: raw, universe } = s.universe === "otc" ? await otcUniverse(s, birdeye, calls, providers) : await birdeyeUniverse(s, birdeye, calls);
  const coins = raw.map((c) => ({ ...c, quality: qualityModel(c, nowSec, s), tier: tierFor(c.market_cap, s) }));
  if (!coins.length) throw new BirdeyeError("Birdeye returned no market data for this universe. Lower the floor or try another chain.", 404);
  const failures = {};
  for (const c of coins) for (const [k, ok] of Object.entries(c.quality.checks)) if (!ok) failures[k] = (failures[k] || 0) + 1;
  const qualified = coins.filter((c) => c.quality.status === "Qualified").length;
  return {
    universe: { ...universe, priced: coins.length, birdeye_calls: calls.n },
    totals: { tracked: coins.length, qualified, watch: coins.length - qualified, untiered: coins.filter((c) => !c.tier).length },
    failures,
    tiers: rank(coins, s),
  };
}
