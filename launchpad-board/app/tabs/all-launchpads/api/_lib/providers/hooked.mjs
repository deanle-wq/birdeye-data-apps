// Optional provider: Hooked's own coin list (hookedpad.com). Birdeye shows no trades for Hooked's
// Token-2022 hook tokens, so its row counts launches only. Without it the Hooked row is hidden and
// its coins stay in the Meteora DBC row.
import { fetchJson, isoSeconds } from "./fetch-json.mjs";

export const HOOKED_LAUNCHES = "https://www.hookedpad.com/api/launches";

/** Every Hooked coin as { mint, t, status }; "graduated" matches Hooked's own graduation count. */
export async function hookedLaunches() {
  const body = await fetchJson(HOOKED_LAUNCHES);
  return (body?.launches || [])
    .filter((x) => x?.mint && x?.launchedAt)
    .map((x) => ({ mint: x.mint, t: isoSeconds(x.launchedAt), status: x.status ?? null }));
}
