// Optional provider: Hyperliquid's public info API, used only for the 5-minute price candles.
// Birdeye's perps endpoints have no candle series, so the chart line depends on this call.
// Returns null when Hyperliquid does not answer; the app then shows the liquidation map without candles.

const INFO_URL = "https://api.hyperliquid.xyz/info";

export async function candles(symbol, { hours = 24, interval = "5m" } = {}) {
  const end = Date.now();
  const start = end - hours * 3600 * 1000;
  try {
    const response = await fetch(INFO_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "candleSnapshot", req: { coin: symbol, interval, startTime: start, endTime: end } }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null;
    const rows = await response.json();
    if (!Array.isArray(rows)) return null;
    return rows.map((row) => ({
      timestamp: Math.floor(Number(row.t) / 1000),
      open: Number(row.o),
      high: Number(row.h),
      low: Number(row.l),
      close: Number(row.c),
      volume: Number(row.v),
    }));
  } catch {
    return null;
  }
}
