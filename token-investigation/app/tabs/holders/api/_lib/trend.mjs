// Holder count vs price for one token, from the source tool token-holder-correlation:
//   token/v1/holder/chart   holder count per hour or day (newest first, at most 100 points per call)
//   defi/history_price      price per hour or day over the same window
// Each holder point gets the latest price at or before its time. Solana only, like the rest of the tab.
import { BirdeyeError, birdeye } from "./birdeye.mjs";

export const WINDOWS = {
  "4D": { chart_type: "1h", price_type: "1H", count: 96, step: 3600 },
  "30D": { chart_type: "1d", price_type: "1D", count: 30, step: 86400 },
  "90D": { chart_type: "1d", price_type: "1D", count: 90, step: 86400 },
};

const fatal = (error) => error.status === 503 || error.status === 429 || error.status === 504;
const pct = (a, b) => (Number.isFinite(a) && Number.isFinite(b) && a > 0 ? ((b - a) / a) * 100 : null);

export async function fetchHolderTrend(address, chain, window, now = Math.floor(Date.now() / 1000)) {
  const w = WINDOWS[window];
  const [holderData, price] = await Promise.all([
    birdeye("/token/v1/holder/chart", { params: { token_address: address, chart_type: w.chart_type, count: w.count }, chain }),
    birdeye("/defi/history_price", {
      params: { address, address_type: "token", type: w.price_type, time_from: now - (w.count + 1) * w.step, time_to: now },
      chain,
    }).then((data) => ({ data }), (error) => {
      if (fatal(error)) throw error;
      return { data: null, error };
    }),
  ]);

  const holders = (Array.isArray(holderData) ? holderData : [])
    .map((row) => ({ t: Number(row.timestamp), holders: Number(row.holder) }))
    .filter((row) => Number.isFinite(row.t) && Number.isFinite(row.holders))
    .sort((a, b) => a.t - b.t);
  if (!holders.length) {
    throw new BirdeyeError("Birdeye has no holder history for this token.", 404);
  }

  const prices = (price.data?.items || [])
    .map((row) => ({ t: Number(row.unixTime), v: Number(row.value) }))
    .filter((row) => Number.isFinite(row.t) && row.v > 0)
    .sort((a, b) => a.t - b.t);
  let k = -1;
  const points = holders.map((row) => {
    while (k + 1 < prices.length && prices[k + 1].t <= row.t) k += 1;
    return { t: row.t, holders: row.holders, price: k < 0 ? null : prices[k].v };
  });

  const priced = points.filter((p) => p.price != null);
  const first = holders[0], last = holders[holders.length - 1];
  return {
    address,
    chain,
    window,
    interval: w.chart_type,
    points,
    summary: {
      holders_start: first.holders,
      holders_end: last.holders,
      holders_change: last.holders - first.holders,
      holders_change_pct: pct(first.holders, last.holders),
      price_start: priced[0]?.price ?? null,
      price_end: priced[priced.length - 1]?.price ?? null,
      price_change_pct: priced.length > 1 ? pct(priced[0].price, priced[priced.length - 1].price) : null,
    },
    warning: priced.length ? null : `Birdeye gave no price history for this window${price.error ? ` (${price.error.message})` : ""}, so only the holder line is drawn.`,
    captured_at: new Date().toISOString(),
    source: "Birdeye Data",
  };
}
