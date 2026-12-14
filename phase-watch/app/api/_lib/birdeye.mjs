// Pooled, paced Birdeye reads for the alert feed.
//
// Every HTTP call goes through lib/phase-tags/js/birdeye.mjs, the one Birdeye caller in this app
// (key from process.env.BIRDEYE_API_KEY, x-chain header, retries, readable errors). One feed build
// makes 100 to 200 calls (two trending lists, then creation info, candles and liquidity per token),
// so this file adds the original dashboard's pool (8 at a time) and AIMD pacer on top: it starts at
// 10 calls/s, slows down by 15% on each 429 and speeds up again after clean answers.
import { BirdeyeError, birdeye, candles15m, creationInfo, hasKey, liquidityHistory } from "../../lib/phase-tags/js/birdeye.mjs";

export { BirdeyeError, hasKey };

const RATE_LIMIT_RETRIES = 3; // on top of the library's own 429 retries

function limiter(max) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= max || !queue.length) return;
    active++;
    const { fn, resolve, reject } = queue.shift();
    fn().then(resolve, reject).finally(() => { active--; next(); });
  };
  return (fn) => new Promise((resolve, reject) => { queue.push({ fn, resolve, reject }); next(); });
}

function pacer({ start = 10, floor = 4, ceiling = 20 } = {}) {
  let rate = start, clean = 0, nextAt = 0;
  return {
    async wait() {
      const now = Date.now();
      const at = Math.max(now, nextAt);
      nextAt = at + 1000 / rate;
      if (at > now) await new Promise((r) => setTimeout(r, at - now));
    },
    ok() { if (++clean >= 8) { rate = Math.min(ceiling, rate + 0.6); clean = 0; } },
    limited() { rate = Math.max(floor, rate * 0.85); clean = 0; },
  };
}

/**
 * Birdeye reads for one chain, through one pool and pacer.
 * @param {string} chain Birdeye chain (x-chain header)
 */
export function client(chain, { concurrency = 8 } = {}) {
  if (!hasKey()) throw new BirdeyeError("BIRDEYE_API_KEY is not set on the server: put it in app/.env for a local run, or in the Vercel project's Environment Variables.", 503);
  let calls = 0;
  const run = limiter(concurrency);
  const pace = pacer();
  const call = (fn) => run(async () => {
    for (let attempt = 0; ; attempt++) {
      await pace.wait();
      calls++;
      try {
        const out = await fn();
        pace.ok();
        return out;
      } catch (error) {
        if (error.status === 429 && attempt < RATE_LIMIT_RETRIES) { pace.limited(); continue; }
        throw error;
      }
    }
  });
  return {
    chain,
    calls: () => calls,
    /** One trending list (`interval` "1h" or "24h"), by rank. */
    trending: (interval, limit) =>
      call(() => birdeye("/defi/token_trending", { sort_by: "rank", sort_type: "asc", interval, offset: 0, limit }, { chain })).then((d) => d?.tokens || []),
    /** Creation time (unix seconds) or null. */
    creationTime: (address) => call(() => creationInfo(address, chain)).then((d) => d?.blockUnixTime || null),
    /** 15-minute candles [unix_time, o, h, l, c, v_usd], oldest first. */
    candles15m: (address, from, to) => call(() => candles15m(address, chain, from, to)),
    /** One-minute liquidity points (for the LP check), or null. */
    liquidityHistory: (address, from, to) => call(() => liquidityHistory(address, chain, from, to)),
  };
}
