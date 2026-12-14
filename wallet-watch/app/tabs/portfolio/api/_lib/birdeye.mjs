// The only place in this app that calls the Birdeye Data API.
// The key is read from the server environment and never sent to the browser.

const API_BASE = "https://public-api.birdeye.so";
const TIMEOUT_MS = 20_000;
const RETRIES = 3;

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
 * Call a Birdeye endpoint and return `data`.
 * @param {string} path   e.g. "/wallet/v2/current-net-worth"
 * @param {object} params query parameters
 * @param {object} [options] { chain: "solana" } sends x-chain; { method: "POST", body: {...} } sends JSON
 */
export async function birdeye(path, params = {}, options = {}) {
  if (!hasKey()) throw new BirdeyeError("BIRDEYE_API_KEY is not set on the server: put it in app/.env for a local run, or in the Vercel project's Environment Variables.", 503);
  const url = new URL(`${API_BASE}${path}`);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
  });
  const method = options.method || "GET";
  const headers = { "X-API-KEY": process.env.BIRDEYE_API_KEY, accept: "application/json" };
  if (options.chain) headers["x-chain"] = options.chain;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const body = options.body !== undefined ? JSON.stringify(options.body) : undefined;

  let lastError;
  for (let attempt = 0; attempt < RETRIES; attempt += 1) {
    let response;
    try {
      response = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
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
      const wait = Number(response.headers.get("retry-after")) * 1000 || 500 * 2 ** attempt;
      await sleep(Math.min(wait, 4000));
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
    return payload.data ?? {};
  }
  throw lastError;
}
