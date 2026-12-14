// The only place in this app that calls the Birdeye Data API. The key is read on the server.
//
// One shared AIMD pacer per client (unchanged from the SAFU Watch engine): a 429 from Birdeye is a
// burst ceiling that refills, not an exhausted quota, so every request waits its turn; the rate is
// trimmed ~15% on a 429, recovers after a few clean calls, and never drops below a working floor.

const BE_BASE = "https://public-api.birdeye.so";

export class BirdeyeError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = "BirdeyeError";
    this.status = status;
  }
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

function pacer({ start = 8, floor = 4, ceiling = 16 } = {}) {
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

// One pacer and one concurrency gate for the whole server instance: several inputs can build at the
// same time, and separate pacers would together push the key past its burst ceiling.
const shared = { pace: pacer(), run: limiter(16) };

/** A paced client: `get(path, chain, params)` resolves to the response's `data`. */
export function birdeye(key = process.env.BIRDEYE_API_KEY, { concurrency = 4 } = {}) {
  if (!key) throw new BirdeyeError("BIRDEYE_API_KEY is not set on the server: put it in app/.env for a local run, or in the Vercel project's Environment Variables.", 503);
  let calls = 0;
  const local = limiter(concurrency);
  const run = (fn) => local(() => shared.run(fn));
  const pace = shared.pace;
  const get = (pathname, chain, params) => run(async () => {
    const url = new URL(pathname, BE_BASE);
    for (const [k, v] of Object.entries(params || {})) url.searchParams.set(k, String(v));
    for (let attempt = 0; ; attempt++) {
      await pace.wait();
      calls++;
      let res;
      let json;
      try {
        // the timeout covers the body too, so the body is read inside the same retry
        res = await fetch(url, { headers: { "X-API-KEY": key, "x-chain": chain, accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
        if (res.ok) json = await res.json();
      } catch (e) {
        if (attempt < 6) continue; // network blip, timeout or a cut-off body
        throw new BirdeyeError(`Birdeye ${pathname}: ${e.message}`, 504);
      }
      if (res.status === 429) { pace.limited(); if (attempt < 20) continue; throw new BirdeyeError("Birdeye rate limit reached. Try again in a minute.", 429); }
      if (res.status >= 500 && attempt < 6) continue;
      if (res.status === 401 || res.status === 403) throw new BirdeyeError("Birdeye rejected the API key, or its plan does not include this endpoint.", 502);
      if (!res.ok) throw new BirdeyeError(`Birdeye ${pathname} HTTP ${res.status}`, 502);
      pace.ok();
      if (json.success === false) throw new BirdeyeError(`Birdeye ${pathname}: ${json.message || "failed"}`, 502);
      return json.data;
    }
  });
  return { get, calls: () => calls, rate: pace.rate };
}
