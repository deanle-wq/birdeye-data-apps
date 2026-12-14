// Moves since a baseline, split by base asset: a coin priced in the quote token moves twice, so its
// USD move = (1 + quote token's move) × (1 + its move against the quote token) − 1.
// From Anthropic Pair Watch (api/_lib/pairs.mjs: priceAt() and the baseline block of buildSnapshot()),
// with the same rules; the baseline moments and the quote token now come from the input.

export const TOP = 40; // coins measured: the most traded ones paired with the quote token
const round = (v, d = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

// baseline USD prices, kept for the life of the instance: `${address}:${at}` -> [price, launched 0|1]
// Only a price that was found is kept; a failed or empty read is tried again next time.
const base = new Map();
const MAX_BASE = 20_000;

// USD price at a moment, from candles.
// - A coin that existed before the moment: the close of the last 15-minute candle that started
//   before it. A coin with no trade in the 24h before falls back to 4-hour candles that ended before
//   the moment, back to its first market (90 days at most): its last trade, however long ago.
// - A coin whose first market opened after the moment: the open of its first candle, read around
//   its own creation time, however late that is, marked "since launch".
// Returns null when Birdeye has no candle yet, and a failed request throws.
async function priceAt(ctx, address, at, { divide = 1, created = null, chain = "solana" } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const candles = async (type, from, to) => {
    const d = await ctx.get(`/defi/v3/ohlcv?address=${address}&type=${type}&time_from=${from}&time_to=${to}`, chain);
    return (d?.items || []).sort((a, b) => a.unix_time - b.unix_time);
  };
  if (created && created >= at) {
    const first = (await candles("15m", created - 900, Math.min(now, created + 6 * 3600)))[0];
    return first ? { px: first.o / divide, launched: true } : null;
  }
  const near = await candles("15m", at - 24 * 3600, Math.min(now, at + 6 * 3600));
  const before = near.filter((c) => c.unix_time < at).at(-1);
  if (before) return { px: before.c / divide, launched: false };
  const from = Math.max(at - 90 * 86400, (created || 0) - 4 * 3600);
  const older = (await candles("4H", from, at)).filter((c) => c.unix_time + 4 * 3600 <= at).at(-1);
  if (older) return { px: older.c / divide, launched: false };
  // listed before the moment but never traded before it: measured from its first trade
  const after = near.find((c) => c.unix_time >= at);
  return after ? { px: after.o / divide, launched: true } : null;
}

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; await fn(items[k]); } }));
}

/**
 * @param ctx      Birdeye client (birdeye.mjs)
 * @param cfg      config (inputs.mjs): quote, chain, baselines
 * @param quote    quote-token overview from the snapshot: price now and the Scaled UI multiplier
 * @param coins    the coins to measure (rows with address, symbol, price, created_at)
 */
export async function buildMoves({ ctx, cfg, quote, coins }) {
  const now = Math.floor(Date.now() / 1000);
  const baselines = cfg.baselines.map((b) => ({ ...b, ready: now >= b.at + 60 }));
  if (base.size > MAX_BASE) base.clear();
  const quoteMove = {};
  for (const b of baselines) {
    if (!b.ready) continue;
    const qk = `${cfg.quote}:${b.at}`;
    if (!base.has(qk)) {
      // OHLCV is raw for Scaled UI tokens: divide by the multiplier
      const p = await priceAt(ctx, cfg.quote, b.at, { divide: quote?.multiplier || 1, chain: cfg.chain }).catch((e) => { ctx.errors.push(`quote candles: ${e.message}`); return null; });
      if (p) base.set(qk, [p.px, 0]);
    }
    await pool(coins.filter((c) => !base.has(`${c.address}:${b.at}`)), 6, async (c) => {
      const p = await priceAt(ctx, c.address, b.at, { created: c.created_at, chain: cfg.chain }).catch((e) => { ctx.errors.push(`candles ${c.symbol}: ${e.message}`); return null; });
      if (p) base.set(`${c.address}:${b.at}`, [p.px, p.launched ? 1 : 0]);
    });
    const qb = base.get(qk)?.[0];
    quoteMove[b.id] = qb && quote?.price ? round(quote.price / qb - 1, 4) : null;
  }
  const rows = coins.map((c, i) => {
    const moves = {};
    for (const b of baselines) {
      if (!b.ready) continue;
      const cb = base.get(`${c.address}:${b.at}`);
      const qb = base.get(`${cfg.quote}:${b.at}`)?.[0];
      if (!cb || !c.price || !cb[0]) { moves[b.id] = null; continue; }
      const usd = c.price / cb[0] - 1;
      // a coin launched after the baseline is measured from its first candle; the quote token's move
      // since the baseline does not apply to it, so it gets no split
      const qm = cb[1] !== 1 && qb && quote?.price ? quote.price / qb - 1 : null;
      moves[b.id] = {
        usd: round(usd, 4),
        quote: qm === null ? null : round(qm, 4),
        coin: qm === null ? null : round((1 + usd) / (1 + qm) - 1, 4),
        since_launch: cb[1] === 1,
      };
    }
    return {
      rank: i + 1, address: c.address, symbol: c.symbol, name: c.name, logo: c.logo, created_at: c.created_at,
      volume_24h: c.volume_24h, liquidity: c.liquidity, mc: c.mc ?? null, price: c.price ?? null, moves,
    };
  });
  return { baselines, quote: { symbol: quote?.symbol || null, price: quote?.price ?? null, moves: quoteMove }, rows };
}
