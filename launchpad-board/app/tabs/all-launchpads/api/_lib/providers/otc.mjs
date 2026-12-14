// Optional provider: OTC's public coin registry (otcdesks.cash), newest first, 60 coins per page.
// OTC launches on the pump.fun and Meteora DBC rails; Birdeye does not label its coins, so the
// registry is the only way to tell them apart. Without it the OTC row is hidden and its coins are
// counted in their rail's row.
import { fetchJson } from "./fetch-json.mjs";

export const OTC_COINS = "https://otcdesks.cash/api/coins";
export const PAGE_SIZE = 60;

/** One registry page: { coins: [{ mint, t }], total }. */
export async function otcPage(page) {
  const body = await fetchJson(`${OTC_COINS}?sort=new&size=${PAGE_SIZE}&page=${page}`);
  const coins = (body?.coins || []).filter((c) => c?.mint).map((c) => ({ mint: c.mint, t: Number(c.createdAt) || null }));
  return { coins, total: Number(body?.total) || null };
}
