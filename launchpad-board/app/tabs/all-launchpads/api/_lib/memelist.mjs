// Counting and listing over Birdeye's meme list (GET /defi/v3/token/meme/list, 30 CU per call).
//
// The list has `has_next` but no total, and enforces offset + limit <= 10,000, so counts are
// measured, not estimated: small windows are listed, larger days are counted by locating their
// last partial page, and windows above the offset cap are split first. countSlice/countWindow are
// the League engine's (league.mjs, fetch_league.py); enumerateBy is the Radar's (fetch_radar.py).

export const MEME_LIST = "/defi/v3/token/meme/list";
export const MEME_LIST_CU = 30;
export const PAGE = 100;
export const OFFSET_CAP = 10000;
const SPLIT_TARGET = 6000;

const num = (v) => (v == null || Number.isNaN(Number(v)) ? 0 : Number(v));
const created = (item) => Number(item?.meme_info?.creation_time) || null;
export const infoTime = (item, field) => Number(item?.meme_info?.[field]) || null;

/** Pager over meme/list for one build: `fetchPage(params)` resolves to the response `data`. */
export class MemeList {
  constructor(fetchPage) {
    this.fetchPage = fetchPage;
    this.calls = 0;
  }

  async page(params, offset) {
    this.calls += 1;
    const data = (await this.fetchPage({ ...params, offset, limit: PAGE })) || {};
    if (!Array.isArray(data.items)) throw new Error(`meme/list returned no item list for ${JSON.stringify(params).slice(0, 160)}`);
    return [data.items, Boolean(data.has_next)];
  }
}

/** The Birdeye page fetcher for one chain. */
export const memeFetcher = (client, chain) => (params) => client.get(MEME_LIST, { chain, params, cu: MEME_LIST_CU });

export const windowParams = (base, start, end) => ({ ...base, min_creation_time: start, max_creation_time: end - 1, sort_by: "creation_time", sort_type: "asc" });

/** Exact count in [start, end), or null above the offset cap. Mirrors fetch_league.count_slice. */
export async function countSlice(pager, base, start, end, first) {
  const params = windowParams(base, start, end);
  let [items, more] = first || (await pager.page(params, 0));
  if (!more) return items.length;
  const lastPage = OFFSET_CAP / PAGE - 1;
  let lo = 0;
  let hi = lastPage + 1;
  let anchorN = PAGE;
  let anchorT = items.length ? created(items[items.length - 1]) : null;
  while (hi - lo > 1) {
    let guess = null;
    if (anchorT && anchorT > start) guess = Math.floor(((anchorN / Math.max(1, anchorT - start + 1)) * (end - start)) / PAGE);
    const mid = guess !== null && lo < guess && guess < hi ? guess : Math.floor((lo + hi) / 2);
    [items, more] = await pager.page(params, mid * PAGE);
    if (items.length && (items.length < PAGE || !more)) return mid * PAGE + items.length;
    if (items.length) {
      lo = mid;
      anchorN = (mid + 1) * PAGE;
      anchorT = created(items[items.length - 1]);
      if (lo === lastPage) return null;
    } else {
      hi = mid;
    }
  }
  return lo === lastPage ? null : (lo + 1) * PAGE;
}

/** Count in [start, end), splitting slices that would exceed the offset cap. Mirrors fetch_league.count_window. */
export async function countWindow(pager, base, start, end) {
  const first = await pager.page(windowParams(base, start, end), 0);
  const [items, more] = first;
  if (more && items.length && end - start > 1) {
    const t = created(items[items.length - 1]);
    if (t && t > start) {
      const est = (PAGE / (t - start + 1)) * (end - start);
      if (est > 0.9 * OFFSET_CAP) {
        const parts = Math.min(Math.floor(est / SPLIT_TARGET) + 1, end - start);
        let total = 0;
        for (let i = 0; i < parts; i++) {
          const a = start + Math.floor(((end - start) * i) / parts);
          const b = start + Math.floor(((end - start) * (i + 1)) / parts);
          total += await countWindow(pager, base, a, b);
        }
        return total;
      }
    }
  }
  const n = await countSlice(pager, base, start, end, first);
  if (n !== null) return n;
  const mid = start + Math.floor((end - start) / 2);
  return (await countWindow(pager, base, start, mid)) + (await countWindow(pager, base, mid, end));
}

const tparams = (base, field, start, end) => ({ ...base, [`min_${field}`]: start, [`max_${field}`]: end - 1, sort_by: field, sort_type: "asc" });

/**
 * Every row with `field` (creation_time or graduated_time) in [start, end), splitting windows that
 * would pass the 10,000 offset cap. Mirrors fetch_radar.enumerate_by; `keep` trims each row.
 */
export async function enumerateBy(pager, base, field, start, end, keep = (i) => i) {
  const params = tparams(base, field, start, end);
  let [items, more] = await pager.page(params, 0);
  if (!more) return items.map(keep);
  const last = infoTime(items[items.length - 1], field);
  if (last && last > start && end - start > 60) {
    const est = (PAGE * (end - start)) / (last - start + 1);
    if (est > 0.8 * OFFSET_CAP) {
      const parts = Math.min(Math.floor(est / SPLIT_TARGET) + 2, Math.floor((end - start) / 30));
      const bounds = Array.from({ length: parts + 1 }, (_, i) => start + Math.floor(((end - start) * i) / parts));
      const out = [];
      for (let i = 0; i < parts; i++) out.push(...(await enumerateBy(pager, base, field, bounds[i], bounds[i + 1], keep)));
      return out;
    }
  }
  const out = items.map(keep);
  for (let page = 1; page < OFFSET_CAP / PAGE; page++) {
    [items, more] = await pager.page(params, page * PAGE);
    out.push(...items.map(keep));
    if (!more) return out;
  }
  const mid = start + Math.floor((end - start) / 2); // the estimate was low: fall back to halves
  return [...(await enumerateBy(pager, base, field, start, mid, keep)), ...(await enumerateBy(pager, base, field, mid, end, keep))];
}

/** The fields the page reads from a meme/list row (fetch_radar.keep). */
export function keep(item) {
  const info = item.meme_info || {};
  const pool = info.pool || {};
  const out = {};
  for (const k of ["address", "symbol", "name", "logo_uri", "market_cap", "liquidity", "holder", "price_change_24h_percent",
    "volume_1h_usd", "volume_24h_usd", "volume_7d_usd", "volume_30d_usd",
    "trade_1h_count", "trade_24h_count", "trade_7d_count", "trade_30d_count", "unique_wallet_24h"]) out[k] = item[k] ?? null;
  out.meme_info = {};
  for (const k of ["source", "platform_name", "platform_id", "creation_time", "graduated", "graduated_time", "progress_percent", "creator"]) out.meme_info[k] = info[k] ?? null;
  out.meme_info.pool = { config: pool.config ?? null };
  return out;
}

/** Launch and alive lists only need identity fields; a 30-day build holds about 75,000 of them. */
export function keepId(item) {
  const info = item.meme_info || {};
  return {
    address: item.address,
    meme_info: {
      source: info.source ?? null,
      platform_name: info.platform_name ?? null,
      platform_id: info.platform_id ?? null,
      creation_time: info.creation_time ?? null,
      graduated: info.graduated ?? null,
      pool: { config: info.pool?.config ?? null },
    },
  };
}

export { num };
