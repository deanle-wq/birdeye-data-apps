// The only place in this app that calls the Birdeye Data API. The key is read on the server.
//
// One shared AIMD pacer per server instance: a 429 from Birdeye is a burst ceiling that refills,
// not an exhausted quota, so every request waits its turn; the rate is trimmed ~15% on a 429,
// recovers after a few clean calls, and never drops below a working floor. Network errors and
// 5xx are retried; 4xx are raised at once with the HTTP status attached (`httpStatus`).

const BE_BASE = "https://public-api.birdeye.so";

export class BirdeyeError extends Error {
  constructor(message, status = 502, httpStatus = null) {
    super(message);
    this.name = "BirdeyeError";
    this.status = status;
    this.httpStatus = httpStatus;
  }
}

export function hasKey() {
  return Boolean(process.env.BIRDEYE_API_KEY);
}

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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function pacer({ start = 8, floor = 3, ceiling = 16 } = {}) {
  let rate = start;
  let clean = 0;
  let next = 0;
  return {
    async wait() {
      const now = Date.now();
      const at = Math.max(now, next);
      next = at + 1000 / rate;
      if (at > now) await new Promise((r) => setTimeout(r, at - now));
    },
    ok() { if (++clean >= 8) { rate = Math.min(ceiling, rate + 0.6); clean = 0; } },
    limited() { rate = Math.max(floor, rate * 0.85); clean = 0; },
    rate: () => Math.round(rate * 10) / 10,
  };
}

// One pacer and one concurrency gate for the whole server instance: several builds can run at the
// same time, and separate pacers would together push the key past its burst ceiling.
const shared = { pace: pacer(), run: limiter(16) };

/**
 * A paced client for one build. Every call names its chain (x-chain) and its compute-unit cost,
 * so the build can report calls and CU the way the original fetcher did.
 *   get(path, { chain, params, cu })  → response `data`
 *   post(path, { chain, body, cu })   → response `data`
 */
export function birdeye(key = process.env.BIRDEYE_API_KEY, { concurrency = 8 } = {}) {
  if (!key) throw new BirdeyeError("BIRDEYE_API_KEY is not set on the server: put it in app/.env for a local run, or in the Vercel project's Environment Variables.", 503);
  let calls = 0;
  let cu = 0;
  const local = limiter(concurrency);
  const run = (fn) => local(() => shared.run(fn));
  const pace = shared.pace;

  const request = (method, pathname, { chain, params, body, cu: cost = 0 }) => run(async () => {
    const url = new URL(pathname, BE_BASE);
    for (const [k, v] of Object.entries(params || {})) {
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    }
    const headers = { "X-API-KEY": key, "x-chain": chain, accept: "application/json" };
    if (body !== undefined) headers["content-type"] = "application/json";
    let limited = 0;
    for (let attempt = 0; ; attempt++) {
      await pace.wait();
      let res;
      let json;
      try {
        // the timeout covers the body too, so the body is read inside the same retry
        res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(40_000) });
        if (res.ok) json = await res.json();
      } catch (e) {
        if (attempt - limited < 6) continue; // network blip, timeout or a cut-off body
        throw new BirdeyeError(`Could not reach Birdeye (${pathname}): ${e.message}`, 504);
      }
      if (res.status === 429) {
        pace.limited();
        limited += 1;
        if (limited > 40) throw new BirdeyeError("Birdeye rate limit reached. Try again in a minute.", 429, 429);
        // the shared pacer trims the rate for everyone; a request refused again and again (another
        // process on the same key) also waits a little on its own, never blocking the others
        if (limited > 3) await sleep(Math.min(5000, Number(res.headers.get("retry-after")) * 1000 || 250 * limited));
        continue;
      }
      if (res.status >= 500 && attempt - limited < 6) continue;
      if (res.status === 401 || res.status === 403) {
        throw new BirdeyeError("Birdeye rejected the API key, or the key's plan does not include this endpoint.", 502, res.status);
      }
      if (!res.ok) throw new BirdeyeError(`Birdeye ${pathname} answered HTTP ${res.status}.`, 502, res.status);
      calls++;
      cu += cost;
      pace.ok();
      if (json.success === false) throw new BirdeyeError(`Birdeye ${pathname}: ${json.message || "request failed"}.`, 502, res.status);
      return json.data;
    }
  });

  return {
    get: (pathname, options) => request("GET", pathname, options),
    post: (pathname, options) => request("POST", pathname, options),
    calls: () => calls,
    cu: () => cu,
    rate: pace.rate,
  };
}

/**
 * The same client, stopped after `max` Birdeye requests: the hard cap of one live build, set on the
 * server (RADAR_MAX_CALLS), never from the request. The request past the cap fails with status 422,
 * which ends the build (it is not retried like a 429).
 */
export function capped(client, max) {
  let started = 0;
  const gate = (call) => (pathname, options) => {
    if (started >= max) {
      return Promise.reject(new BirdeyeError(`The live build stopped at its cap of ${max.toLocaleString("en-US")} Birdeye calls. Pick a shorter range, or open the saved snapshot.`, 422));
    }
    started += 1;
    return call(pathname, options);
  };
  return { ...client, get: gate(client.get), post: gate(client.post), started: () => started, max };
}
