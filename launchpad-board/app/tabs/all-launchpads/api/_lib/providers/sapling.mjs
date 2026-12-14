// Optional provider: Sapling's public coin list (sapling.cash). Sapling coins launch on pump.fun,
// paired with ZEC. Without it the Sapling row is hidden and its coins stay in the pump.fun row.
import { fetchJson, isoSeconds } from "./fetch-json.mjs";

export const SAPLING_COINS = "https://sapling.cash/api/coins";

/** Every Sapling coin as { mint, t }. The API caps a response at 200; newest-first plus the default
 *  order together cover every coin while Sapling has fewer than 400 (same as the original). */
export async function saplingCoins() {
  const seen = new Map();
  for (const query of ["?sort=newest&limit=200", "?limit=200"]) {
    const list = await fetchJson(SAPLING_COINS + query);
    for (const c of Array.isArray(list) ? list : []) {
      if (c?.mint && c?.launchedAt) seen.set(c.mint, isoSeconds(c.launchedAt));
    }
  }
  return [...seen].map(([mint, t]) => ({ mint, t }));
}
