"use strict";
// The bubble map's calculation, unchanged from the source page (app.js drawHolderMap):
//   - holders sorted by balance, largest first, cut to the Top N view (100 or 500);
//   - shares of total supply for the top 1, 10 and 50;
//   - clusters by rank: three rings around the centre (ranks 1-30, 31-140, 141+),
//     placed on a golden-angle spiral with a fixed jitter, so the same list always
//     draws the same picture;
//   - bubble radius 2 to 24 px by the square root of balance / largest balance;
//   - the top 10 drawn in gold.
// Loaded by index.html (global `Bubble`) and by the Node tests (module.exports).
const Bubble = (() => {
  const RINGS = [
    { id: "inner", label: "Inner ring", from: 1, to: 30, radius: 0.31 },
    { id: "middle", label: "Middle ring", from: 31, to: 140, radius: 0.4 },
    { id: "outer", label: "Outer ring", from: 141, to: Infinity, radius: 0.48 },
  ];
  const TOP_HIGHLIGHT = 10;
  const VIEWS = [100, 500];
  const DEFAULT_VIEW = 500;
  const GOLDEN_ANGLE = 2.399963;
  const CENTRE_RADIUS = 0.22;

  const amount = (holder) => Number(holder && holder.ui_amount) || 0;

  function sortHolders(items) {
    return [...(items || [])].sort((a, b) => amount(b) - amount(a));
  }

  function topHolders(items, view = DEFAULT_VIEW) {
    return sortHolders(items).slice(0, view);
  }

  // Percent of supply, or null when Birdeye gave no supply (the source divided by 1).
  function share(value, supply) {
    return supply > 0 ? (value / supply) * 100 : null;
  }

  function summary(holders, supply) {
    const sum = (n) => holders.slice(0, n).reduce((s, h) => s + amount(h), 0);
    return {
      top1: share(holders.length ? amount(holders[0]) : 0, supply),
      top10: share(sum(10), supply),
      top50: share(sum(50), supply),
      mapped: holders.length,
    };
  }

  function ringOf(index) {
    return index < 30 ? RINGS[0] : index < 140 ? RINGS[1] : RINGS[2];
  }

  // World coordinates of every bubble for a canvas of width × height (CSS px).
  function layout(holders, supply, width, height) {
    const cx = width / 2;
    const cy = height / 2;
    const max = Math.max(...holders.map(amount), 1);
    return holders.map((holder, i) => {
      const ring = ringOf(i);
      const angle = i * GOLDEN_ANGLE + (i % 13) * 0.011;
      const jitter = ((i * 37) % 23) / 23;
      const radius = Math.min(width, height) * (ring.radius + jitter * 0.08);
      return {
        wx: cx + Math.cos(angle) * radius,
        wy: cy + Math.sin(angle) * radius,
        r: Math.max(2, Math.min(24, 2 + Math.sqrt(amount(holder) / max) * 22)),
        holder,
        rank: i + 1,
        ring: ring.id,
        top: i < TOP_HIGHLIGHT,
        share: share(amount(holder), supply),
      };
    });
  }

  // Holders and supply share per ring, for the legend.
  function ringTotals(holders, supply) {
    return RINGS.map((ring) => {
      const members = holders.slice(ring.from - 1, ring.to === Infinity ? undefined : ring.to);
      const total = members.reduce((s, h) => s + amount(h), 0);
      return { ...ring, count: members.length, share: share(total, supply) };
    });
  }

  return { RINGS, TOP_HIGHLIGHT, VIEWS, DEFAULT_VIEW, CENTRE_RADIUS, sortHolders, topHolders, summary, layout, ringOf, ringTotals, share };
})();

if (typeof module !== "undefined" && module.exports) module.exports = Bubble;
