import { guard } from "./_lib/guard.mjs";
// GET /api/markets → every Hyperliquid perps market Birdeye lists, by open interest, for the market picker.
import { perps } from "./_lib/birdeye.mjs";
import { fail, onlyGet, send } from "./_lib/http.mjs";

// The list pages through Birdeye (up to MAX_PAGES calls), so it is cached: one walk per 10 minutes per
// instance, shared by every visitor and every concurrent request (one walk in flight at a time), and the
// edge caches the answer for 10 minutes. If a walk fails, the last good list is served.
const PAGE = 20; // the endpoint's maximum page size
const MAX_PAGES = 20; // hard cap: at most 20 calls per walk (400 markets)
const TTL_MS = 10 * 60 * 1000;
let cache = { at: 0, rows: null };
let walking = null;

async function walk() {
  const rows = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const data = await perps("/perps/v1/token/list", { offset: page * PAGE, limit: PAGE });
    const items = Array.isArray(data) ? data : [];
    rows.push(...items.map((item) => ({ symbol: item.token, open_interest: Number(item.open_interest || 0) })));
    if (items.length < PAGE) break;
  }
  cache = { at: Date.now(), rows };
  return rows;
}

async function allMarkets() {
  if (cache.rows && Date.now() - cache.at < TTL_MS) return cache.rows;
  walking ||= walk().finally(() => { walking = null; });
  try {
    return await walking;
  } catch (error) {
    if (cache.rows) return cache.rows; // stale but good
    throw error;
  }
}

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGet(request, response)) return;
  try {
    const markets = await allMarkets();
    return send(response, 200, { markets, captured_at: new Date(cache.at).toISOString() }, "s-maxage=600, stale-while-revalidate=300");
  } catch (error) {
    return fail(response, error);
  }
}
