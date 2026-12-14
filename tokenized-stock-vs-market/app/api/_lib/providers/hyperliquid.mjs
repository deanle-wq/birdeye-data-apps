// Optional reference: Hyperliquid's public info API (no key), candles of a stock perp such as xyz:NVDA (HIP-3).
// Used only when the `perp` input is set; the default reference is Birdeye (providers/peers.mjs). A perp trades
// around the clock, so it gives a stock price while the US market is closed, which Birdeye cannot.
// Hyperliquid keeps only the latest 5,000 candles per interval, so an older window falls back to a
// coarser interval (5m covers about 17 days, 15m about 52, 1h about 208).
// Returns null when turned off (HYPERLIQUID=0), the market is unknown, or the call fails; the caller then
// falls back to the Birdeye reference.

const INTERVALS = { "5m": "5m", "15m": "15m", "1H": "1h" };
const SECONDS = { "5m": 300, "15m": 900, "1h": 3600 };
const LADDER = ["5m", "15m", "1h"];

export function enabled() {
  return !/^(0|false|off|no)$/i.test(String(process.env.HYPERLIQUID || ""));
}

async function snapshot(coin, interval, from, to) {
  const response = await fetch("https://api.hyperliquid.xyz/info", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "candleSnapshot", req: { coin, interval, startTime: from * 1000, endTime: (to - 1) * 1000 } }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) return [];
  const rows = await response.json();
  return Array.isArray(rows) ? rows.map((x) => ({ t: Math.floor(x.t / 1000), c: Number(x.c) })).filter((b) => Number.isFinite(b.c) && b.c > 0 && b.t >= from && b.t < to) : [];
}

/** @returns {Promise<{provider, symbol, interval, seconds, bars: {t, c}[]}|null>} */
export async function candles(coin, from, to, interval) {
  if (!enabled() || !coin) return null;
  try {
    let best = null;
    for (const iv of LADDER.slice(LADDER.indexOf(INTERVALS[interval] || "5m"))) {
      const rows = await snapshot(coin, iv, from, to);
      if (rows.length && (!best || rows[0].t < best.bars[0].t)) best = { provider: "hyperliquid", symbol: coin, interval: iv, seconds: SECONDS[iv], bars: rows };
      if (rows.length && rows[0].t <= from + Math.max(3600, 2 * SECONDS[iv])) break; // covers the start of the window
    }
    return best;
  } catch {
    return null;
  }
}
