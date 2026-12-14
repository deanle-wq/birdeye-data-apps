// Fallback liquidation map, unchanged from the original market.js: used only when
// Birdeye's provider map is empty. Estimates each position's liquidation price from
// entry_price +/- margin_used / |size| and buckets the notional into 24 price bands.

function estimateLiquidation(position) {
  const size = Number(position.size || 0);
  const entry = Number(position.entry_price || 0);
  const margin = Number(position.margin_used || 0);
  if (!size || !entry || !margin) return null;
  return Math.max(0, size > 0 ? entry - margin / Math.abs(size) : entry + margin / Math.abs(size));
}

export function deriveMap(positions, mark) {
  const points = positions
    .map((position) => ({ position, price: estimateLiquidation(position) }))
    .filter(({ price }) => price && price > 0);
  if (!points.length) return [];
  const prices = points.map(({ price }) => price);
  const minimum = Math.min(...prices);
  const span = Math.max(Math.max(...prices) - minimum, mark * 0.16, 0.0001);
  const step = span / 24;
  const rows = Array.from({ length: 24 }, (_, index) => ({
    low_price: minimum + index * step,
    high_price: minimum + (index + 1) * step,
    position_count: 0,
    long_liq_value: 0,
    short_liq_value: 0,
    cum_long_liq_value: 0,
    cum_short_liq_value: 0,
  }));
  points.forEach(({ position, price }) => {
    const index = Math.min(23, Math.max(0, Math.floor((price - minimum) / step)));
    const size = Number(position.size || 0);
    const value = Number(position.position_value || Math.abs(size) * mark);
    rows[index].position_count += 1;
    rows[index][size >= 0 ? "long_liq_value" : "short_liq_value"] += value;
  });
  let longCumulative = 0;
  rows.forEach((row) => {
    longCumulative += row.long_liq_value;
    row.cum_long_liq_value = longCumulative;
  });
  let shortCumulative = 0;
  [...rows].reverse().forEach((row) => {
    shortCumulative += row.short_liq_value;
    row.cum_short_liq_value = shortCumulative;
  });
  return rows;
}
