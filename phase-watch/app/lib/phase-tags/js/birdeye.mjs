// The only place in the JS half of this library that calls the Birdeye Data API.
// The key comes from process.env.BIRDEYE_API_KEY. Mirrors python/birdeye.py.

const API_BASE = "https://public-api.birdeye.so";
const TIMEOUT_MS = 30_000;
const RETRIES = 4;

export class BirdeyeError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = "BirdeyeError";
    this.status = status;
  }
}

export function hasKey() {
  return Boolean(process.env.BIRDEYE_API_KEY);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * GET a Birdeye endpoint and return its `data`.
 * @param {string} path e.g. "/defi/v3/ohlcv"
 * @param {object} params query parameters
 * @param {object} [options] { chain: "solana" } sends x-chain
 */
export async function birdeye(path, params = {}, { chain = "solana" } = {}) {
  if (!hasKey()) throw new BirdeyeError("BIRDEYE_API_KEY is not set. Put it in app/.env or export it.", 503);
  const url = new URL(path, API_BASE);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
  const headers = { "X-API-KEY": process.env.BIRDEYE_API_KEY, "x-chain": chain, accept: "application/json" };

  let lastError;
  for (let attempt = 0; attempt < RETRIES; attempt += 1) {
    let res;
    try {
      res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) {
      lastError = new BirdeyeError(error.name === "TimeoutError" ? `Birdeye ${path} did not answer in time.` : `Could not reach Birdeye (${path}).`, 504);
      await sleep(500 * 2 ** attempt);
      continue;
    }
    if (res.status === 429) {
      lastError = new BirdeyeError("Birdeye rate limit reached. Try again in a few seconds.", 429);
      const wait = Number(res.headers.get("retry-after")) * 1000 || 600 * 2 ** attempt;
      await sleep(Math.min(wait, 5000));
      continue;
    }
    if (res.status >= 500 && attempt < RETRIES - 1) {
      lastError = new BirdeyeError(`Birdeye ${path} failed (HTTP ${res.status}).`, 502);
      await sleep(500 * 2 ** attempt);
      continue;
    }
    const body = await res.json().catch(() => ({}));
    if (res.status === 401 || res.status === 403) throw new BirdeyeError("Birdeye rejected the API key, or the key's plan does not include this endpoint.", 502);
    if (!res.ok || body.success === false) {
      const detail = body.message ? `: ${body.message}` : ` (HTTP ${res.status})`;
      throw new BirdeyeError(`Birdeye ${path} failed${detail}`, res.status >= 500 ? 502 : 400);
    }
    return body.data ?? {};
  }
  throw lastError;
}

/* The four reads the live tagger needs, one function per endpoint. */

/** Price and market cap (supply = market_cap / price). */
export const marketData = (address, chain) => birdeye("/defi/v3/token/market-data", { address }, { chain });

/** Creation time (`blockUnixTime`), used for the token's age and where wave counting starts. */
export const creationInfo = (address, chain) => birdeye("/defi/token_creation_info", { address }, { chain });

/** 15-minute candles from `from` to `to`, as [unix_time, o, h, l, c, v_usd], oldest first. */
export async function candles15m(address, chain, from, to) {
  const d = await birdeye("/defi/v3/ohlcv", { address, type: "15m", time_from: from, time_to: to, count_limit: 5000 }, { chain });
  return (d.items || []).map((c) => [c.unix_time, c.o, c.h, c.l, c.c, c.v_usd || 0]);
}

/** One-minute liquidity points from `from` to `to`, newest first (for the LP check). */
export async function liquidityHistory(address, chain, from, to) {
  const d = await birdeye("/defi/v3/liquidity/history/token", { address, time_from: from, time_to: to }, { chain });
  return d.items ?? null;
}
