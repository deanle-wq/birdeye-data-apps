// Needed provider: pump.fun's public frontend API, for the list of tokens a wallet created.
// Birdeye has no "tokens created by this wallet" list, so this tab cannot work without it.
// The original fetched GET frontend-api-v3.pump.fun/coins?creator=<wallet> (now 404). The same list is now at
// GET /coins-v2/user-created-coins/<wallet>: 50 per page, launchpad tokens ordered by market cap (largest first),
// `count` = every token the wallet created, and offsets past 200 come back empty, so at most 250 are listed.
// Returns null when pump.fun does not answer; the route turns that into a clear message.

const BASE = process.env.PUMPFUN_API_URL || "https://frontend-api-v3.pump.fun";
const PAGE = 50;
const MAX_OFFSET = 200; // pump.fun answers empty past this offset (checked 2026-12-07)
const TIMEOUT_MS = 15_000;

async function page(wallet, offset) {
  const url = `${BASE}/coins-v2/user-created-coins/${encodeURIComponent(wallet)}?limit=${PAGE}&offset=${offset}&includeNsfw=true`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (response.status === 429 || response.status >= 500) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
        continue;
      }
      if (!response.ok) return null;
      const body = await response.json();
      return Array.isArray(body?.coins) ? body : null;
    } catch {
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  return null;
}

/** { total, tokens, listed_all } for a creator wallet, or null when pump.fun fails on the first page. */
export async function createdTokens(wallet) {
  const first = await page(wallet, 0);
  if (!first) return null;
  const total = Number(first.count) || first.coins.length;
  const offsets = [];
  for (let o = PAGE; o <= MAX_OFFSET && o < total; o += PAGE) offsets.push(o);
  const rest = await Promise.all(offsets.map((o) => page(wallet, o)));
  const seen = new Set();
  const tokens = [];
  for (const coin of [first, ...rest].flatMap((p) => p?.coins || [])) {
    if (!coin?.mint || seen.has(coin.mint)) continue;
    seen.add(coin.mint);
    tokens.push(coin);
  }
  return { total: Math.max(total, tokens.length), tokens, pages_failed: rest.filter((p) => !p).length };
}
