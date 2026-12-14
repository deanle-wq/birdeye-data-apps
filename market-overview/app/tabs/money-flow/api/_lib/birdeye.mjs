// The only place in this app that calls the Birdeye Data API.
// The key is read from the server environment and never sent to the browser.

const API_BASE = "https://public-api.birdeye.so";
const TIMEOUT_MS = 15_000;
const RETRIES = 4; // 429 is a burst ceiling: back off 0.6 s, 1.2 s, 2.4 s (or Retry-After)

// Only the endpoints the six cards need, so the key cannot be turned into a
// general-purpose proxy for the whole Birdeye API.
const ALLOWED = [
  { method: "POST", prefix: "/defi/v3/token/money-flow" }, // card 1
  { method: "GET", prefix: "/defi/token_overview" }, // card 2 (includes=money_flow)
  { method: "GET", prefix: "/defi/v3/token/trade-data/single" }, // card 3 (includes=money_flow)
  { method: "GET", prefix: "/defi/v3/token/trade-data/multiple" }, // card 4 (includes=money_flow)
  { method: "GET", prefix: "/defi/v3/token/meta-data/single" }, // token name and symbol for the page title
  { method: "GET", prefix: "/defi/v3/token/meta-data/multiple" }, // symbols for the card 4 board
  { method: "GET", prefix: "/token/v1/wallet-tags-tracker" }, // card 5 (tagged-wallet flow per bucket)
  { method: "GET", prefix: "/smart-money/v1/token/list" }, // card 6 (Smart Money token list)
];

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

export function isAllowedPath(method, path) {
  // fetch() normalises "..", so a prefix match alone would let a crafted path
  // climb out of the allowlist and reach another Birdeye endpoint.
  if (!path.startsWith("/") || /\.\.|\/\/|\\/.test(path)) return false;
  return ALLOWED.some((rule) => rule.method === method && path === rule.prefix);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Call a Birdeye endpoint and return its `data`.
 * @param {string} path    e.g. "/defi/token_overview"
 * @param {object} options { params, method, body, chain }
 */
export async function birdeye(path, options = {}) {
  const method = options.method || "GET";
  if (!isAllowedPath(method, path)) throw new BirdeyeError("This endpoint is not part of the money flow cards.", 500);
  if (!hasKey()) throw new BirdeyeError("BIRDEYE_API_KEY is not set on the server: put it in app/.env for a local run, or in the Vercel project's Environment Variables.", 503);

  const url = new URL(`${API_BASE}${path}`);
  Object.entries(options.params || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
  });
  const headers = {
    "X-API-KEY": process.env.BIRDEYE_API_KEY,
    "x-chain": options.chain || "solana",
    accept: "application/json",
  };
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
      });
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
      const wait = Number(response.headers?.get?.("retry-after")) * 1000 || 600 * 2 ** attempt;
      await sleep(Math.min(wait, 4000));
      continue;
    }
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401) throw new BirdeyeError("Birdeye rejected the API key.", 502);
    if (response.status === 403) {
      throw new BirdeyeError("The key's Birdeye plan does not include this endpoint (money flow needs the Lite plan or higher).", 502);
    }
    if (!response.ok || payload.success === false) {
      const detail = payload.message ? `: ${payload.message}` : ` (HTTP ${response.status})`;
      throw new BirdeyeError(`Birdeye request failed${detail}`, response.status >= 500 ? 502 : 400);
    }
    return payload.data;
  }
  throw lastError;
}
