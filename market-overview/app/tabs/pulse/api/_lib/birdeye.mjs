// The only place in this tab that calls the Birdeye Data API.
// The key is read from the server environment and never sent to the browser.

const API_BASE = "https://public-api.birdeye.so";
const TIMEOUT_MS = 20_000;
const RETRIES = 4; // 429 is a burst ceiling: back off 0.6 s, 1.2 s, 2.4 s (or Retry-After)

// Raw integers that can pass 2^53 (lamports, supplies, balances): kept as exact strings, as the source's
// fetch_snapshot.py stringify_exact_integers() did.
const EXACT_FIELDS = new Set([
  "amount", "supply", "lamports", "pre_balance", "post_balance", "rent_epoch", "token_total_supply",
  "real_quote_reserves", "real_token_reserves", "virtual_quote_reserves", "virtual_token_reserves",
]);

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

/** JSON.parse reviver: exact integer fields become strings (uses the source text when the runtime offers it). */
export function exactReviver(key, value, context) {
  if (EXACT_FIELDS.has(key) && typeof value === "number" && Number.isInteger(value)) {
    return typeof context?.source === "string" ? context.source : String(value);
  }
  return value;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Call a Birdeye endpoint and return its `data`.
 * @param {string} path e.g. "/blockchain/v1/account/detail"
 * @param {{method?: string, params?: object, body?: object, chain?: string}} options
 */
export async function birdeye(path, options = {}) {
  if (!hasKey()) throw new BirdeyeError("BIRDEYE_API_KEY is not set on the server: put it in app/.env for a local run, or in the Vercel project's Environment Variables.", 503);
  const method = options.method || "GET";
  const url = new URL(`${API_BASE}${path}`);
  Object.entries(options.params || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
  });
  const headers = { "X-API-KEY": process.env.BIRDEYE_API_KEY, accept: "application/json", "x-chain": options.chain || "solana" };
  if (options.body) headers["content-type"] = "application/json";

  let lastError;
  for (let attempt = 0; attempt < RETRIES; attempt += 1) {
    let response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body: options.body ? JSON.stringify(options.body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
    } catch (error) {
      lastError = new BirdeyeError(error.name === "TimeoutError" ? "Birdeye did not answer in time." : "Could not reach Birdeye.", 504);
      await sleep(400 * 2 ** attempt);
      continue;
    }
    if (response.status === 429) {
      lastError = new BirdeyeError("Birdeye rate limit reached. Try again in a few seconds.", 429);
      const wait = Number(response.headers.get("retry-after")) * 1000 || 600 * 2 ** attempt;
      await sleep(Math.min(wait, 4000));
      continue;
    }
    const text = await response.text();
    let payload = {};
    try {
      payload = JSON.parse(text, exactReviver);
    } catch {
      payload = {};
    }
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
