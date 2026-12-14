// The only place in this app that calls the Birdeye Data API.
// The key is read from the server environment and never sent to the browser.

const API_BASE = "https://public-api.birdeye.so";
const TIMEOUT_MS = 15_000;
const RETRIES = 4; // 429 is a burst ceiling: back off 0.6 s, 1.2 s, 2.4 s (or Retry-After)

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
 * @param {string} path   e.g. "/defi/v3/token/market-data/multiple"
 * @param {object} params query parameters
 * @param {string} chain  sent as the x-chain header ("solana", "base", ...)
 */
export async function birdeye(path, params = {}, chain = "solana") {
  if (!hasKey()) throw new BirdeyeError("BIRDEYE_API_KEY is not set on the server: put it in app/.env for a local run, or in the Vercel project's Environment Variables.", 503);
  const url = new URL(`${API_BASE}${path}`);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
  });
  const headers = { "X-API-KEY": process.env.BIRDEYE_API_KEY, accept: "application/json", "x-chain": chain };

  let lastError;
  for (let attempt = 0; attempt < RETRIES; attempt += 1) {
    let response;
    try {
      response = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) {
      lastError = new BirdeyeError(
        error.name === "TimeoutError" ? "Birdeye did not answer in time." : "Could not reach Birdeye.",
        504,
      );
      await sleep(400 * 2 ** attempt);
      continue;
    }
    if (response.status === 429) {
      lastError = new BirdeyeError("Birdeye rate limit reached. Try again in a few seconds.", 429);
      const wait = Number(response.headers.get("retry-after")) * 1000 || 600 * 2 ** attempt;
      await sleep(Math.min(wait, 4000));
      continue;
    }
    if (response.status >= 500 && attempt < RETRIES - 1) {
      // the source retried 5xx as well as 429
      lastError = new BirdeyeError(`Birdeye answered HTTP ${response.status}.`, 502);
      await sleep(1200 * (attempt + 1));
      continue;
    }
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401 || response.status === 403) {
      throw new BirdeyeError("Birdeye rejected the API key, or the key's plan does not include this endpoint.", 502);
    }
    if (!response.ok || payload.success === false) {
      const detail = payload.message ? `: ${payload.message}` : ` (HTTP ${response.status})`;
      throw new BirdeyeError(`Birdeye request failed${detail}`, response.status >= 500 ? 502 : 400);
    }
    return payload.data;
  }
  throw lastError;
}
