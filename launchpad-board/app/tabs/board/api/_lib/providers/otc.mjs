// Public list provider: OTC's coin registry (otcdesks.cash/api/coins), no key.
// Ported from the discovery step of an earlier Birdeye Data tool: top coins by
// OTC 24h volume, top by market cap and the newest launches, de-duplicated, then a cheap pre-filter
// on OTC's own figures so dust coins never cost a Birdeye call. Market numbers always come from
// Birdeye; OTC's figures are used only for that pre-filter.
// Returns null when OTC does not answer; the route then says this list needs OTC.
// OTC_API_URL (optional) points the list at another host, for example to check that message.

const OTC_BASE = (process.env.OTC_API_URL || "https://otcdesks.cash/api").replace(/\/$/, "");
/** The host the list is read from, named in the message when it does not answer. */
export const SOURCE = (() => { try { return new URL(OTC_BASE).host; } catch { return OTC_BASE; } })();
const USER_AGENT = "Mozilla/5.0 (compatible; BirdeyeData-LaunchpadBoard/1.0)";
const PAGE = 60; // OTC caps a coins page at 60

export const UNIVERSE = { volumePages: 2, marketCapPages: 1, newPages: 2, minOtcMarketCap: 5_000, minOtcVolume24h: 2_000 };

const finite = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

async function page(sort, n) {
  const response = await fetch(`${OTC_BASE}/coins?page=${n}&size=${PAGE}&sort=${sort}&dir=desc`, {
    headers: { accept: "application/json", "user-agent": USER_AGENT },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`OTC answered HTTP ${response.status}`);
  return response.json();
}

/** @returns {Promise<{total:number, seen:number, coins:object[], failed_pages:number}|null>} */
export async function coins(universe = UNIVERSE) {
  const plan = [
    ["volume24h", universe.volumePages],
    ["marketCap", universe.marketCapPages],
    ["new", universe.newPages],
  ].flatMap(([sort, pages]) => Array.from({ length: pages }, (_, n) => ({ sort, n })));
  const pages = await Promise.all(plan.map(({ sort, n }) => page(sort, n).catch(() => null)));
  if (pages.every((p) => !p)) return null;
  const byMint = new Map();
  const topByMarketCap = new Set();
  let total = 0;
  pages.forEach((p, i) => {
    if (!p) return;
    total = Math.max(total, Number(p.total) || 0);
    for (const c of p.coins || []) {
      if (!c?.mint) continue;
      if (plan[i].sort === "marketCap") topByMarketCap.add(c.mint);
      if (byMint.has(c.mint)) continue;
      const snap = c.snapshot || {};
      byMint.set(c.mint, {
        address: c.mint,
        symbol: c.symbol || null,
        name: c.name || null,
        logo_uri: typeof c.image === "string" && /^https?:\/\//.test(c.image) ? c.image : null,
        launched_at: finite(c.createdAt),
        type: c.category || null,
        route: c.rewardMint || null, // the reward route; the screener's identity gate requires it for OTC
        _otc: { market_cap: finite(snap.marketCap), volume_24h: finite(snap.volume24h) },
      });
    }
  });
  const seen = [...byMint.values()];
  const kept = seen
    .filter((c) => topByMarketCap.has(c.address) || (c._otc.market_cap ?? 0) >= universe.minOtcMarketCap || (c._otc.volume_24h ?? 0) >= universe.minOtcVolume24h)
    .sort((a, b) => (b._otc.volume_24h ?? 0) - (a._otc.volume_24h ?? 0))
    .map(({ _otc, ...c }) => c);
  return { total, seen: seen.length, coins: kept, failed_pages: pages.filter((p) => !p).length };
}
