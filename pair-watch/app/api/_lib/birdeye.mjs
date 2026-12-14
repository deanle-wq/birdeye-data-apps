// The only place in this app that calls the Birdeye Data API. The key is read from the server
// environment and never sent to the browser.
//
// One shared pacer per server instance, from the GTA VI Coin Watch engine: a 429 is a burst ceiling that
// refills, not an exhausted quota, so every request waits its turn; the rate is trimmed ~15% on a 429,
// recovers after a few clean calls, and never drops below a working floor.
// library: two lanes share that rate, because a cold census is thousands of calls and another quote token
// may be opened while it runs. What a page shows first (the quote token, a census's first page, market caps)
// goes ahead of census pages, and the censuses of different quote tokens take turns. A 429 pauses every
// lane for a moment, instead of each waiting call being refused on its own.

const API_BASE = "https://public-api.birdeye.so";
const TIMEOUT_MS = 20_000;
const ATTEMPTS = 7; // timeouts, dropped connections and 5xx
// The key is often shared, so 429 bursts can last seconds. A census page gives up after 10 refusals (it is
// read again later in the scan); a call the page waits for keeps trying for up to a minute.
const CENSUS_LIMITED_ATTEMPTS = 10;
const FIRST_PATIENCE_MS = 60_000;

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

/** Hands out request slots: lane "first" ahead of lane "census", and censuses in turn by `key`. */
export function scheduler({ start = 12, floor = 5, ceil = 20, now = Date.now } = {}) {
  let rate = start, nextAt = 0, clean = 0, hits = 0, lastHit = 0, timer = null, turn = 0;
  const first = [];
  const census = new Map(); // quote token -> waiting calls; the Map's order is the turn order
  const takeCensus = () => {
    const [entry] = census;
    if (!entry) return null;
    const [key, queue] = entry;
    const job = queue.shift();
    census.delete(key);
    if (queue.length) census.set(key, queue); // back of the line
    return job;
  };
  // one slot in five still goes to a waiting census, so a busy page cannot stop it
  const pick = () => (first.length && !(census.size && ++turn % 5 === 0) ? first.shift() : takeCensus() || first.shift());
  const pump = () => {
    if (timer || (!first.length && !census.size)) return;
    timer = setTimeout(() => {
      timer = null;
      if (nextAt > now()) return pump(); // a 429 moved the line back while this slot was waiting
      nextAt = now() + 1000 / rate;
      pick()?.();
      pump();
    }, Math.max(0, nextAt - now()));
  };
  return {
    slot(lane = "first", key = "") {
      return new Promise((resolve) => {
        if (lane === "census") { if (!census.has(key)) census.set(key, []); census.get(key).push(resolve); } else first.push(resolve);
        pump();
      });
    },
    ok() { hits = 0; if (++clean >= 8) { rate = Math.min(ceil, rate + 0.6); clean = 0; } },
    // several calls in flight are refused together: that is one hit, and one pause for everybody
    hit() {
      clean = 0;
      if (now() - lastHit < 500) return;
      lastHit = now();
      hits++;
      rate = Math.max(floor, rate * 0.85);
      nextAt = Math.max(nextAt, now() + Math.min(3000, 500 * hits));
    },
    get rate() { return rate; },
  };
}
const shared = scheduler();

// Since when every call of this instance has been refused (429), so the page can say so instead of building forever.
export const REFUSED_AFTER_MS = Number(process.env.PAIR_REFUSED_AFTER_MS) || 60_000;
let refusedSince = null;
let refusedLast = 0;
/** The time the refusals began, once they have gone on for REFUSED_AFTER_MS without one call getting through; else null. */
export function refusingSince(now = Date.now()) {
  return refusedSince && now - refusedLast < 30_000 && now - refusedSince >= REFUSED_AFTER_MS ? new Date(refusedSince).toISOString() : null;
}

/**
 * A client for one build. `ctx.get(pathWithQuery, chain)` resolves to the response's `data`;
 * `{ lane: "census", key: quote }` as the third argument queues the call behind what the page waits for.
 * `ctx.calls` counts requests and `ctx.errors` collects soft failures the caller chose to keep.
 */
export function birdeyeClient(key = process.env.BIRDEYE_API_KEY) {
  if (!key) throw new BirdeyeError("BIRDEYE_API_KEY is not set on the server: put it in app/.env for a local run, or in the Vercel project's Environment Variables.", 503);
  const ctx = { calls: 0, errors: [], lim: shared };
  ctx.get = async (url, chain = "solana", { lane = "first", key: turnKey = "" } = {}) => {
    const path = url.split("?")[0];
    let last = null;
    let limited = 0;
    const since = Date.now();
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      await shared.slot(lane, turnKey);
      ctx.calls++;
      let res;
      let body = null;
      try {
        res = await fetch(`${API_BASE}${url}`, {
          headers: { "X-API-KEY": key, "x-chain": chain, accept: "application/json" },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        // a 429 is a burst ceiling that refills: trim the shared rate, pause every lane, queue again
        if (res.status === 429) {
          refusedSince ??= Date.now();
          refusedLast = Date.now();
          shared.hit();
          last = new BirdeyeError("Birdeye rate limit reached. Try again in a minute.", 429);
          limited++;
          if (lane === "census" ? limited >= CENSUS_LIMITED_ATTEMPTS : Date.now() - since > FIRST_PATIENCE_MS) break;
          attempt--; // a 429 does not use up one of the failure attempts
          continue;
        }
        refusedSince = null; // Birdeye answered, whatever it answered
        body = await res.json().catch(() => null);
      } catch (error) {
        // timeouts and dropped connections: try again
        last = new BirdeyeError(error.name === "TimeoutError" ? `Birdeye ${path} did not answer in time.` : `Could not reach Birdeye (${path}).`, 504);
        continue;
      }
      if (res.status === 401 || res.status === 403) {
        throw new BirdeyeError("Birdeye rejected the API key, or the key's plan does not include this endpoint.", 502);
      }
      if (res.status >= 500) {
        last = new BirdeyeError(`Birdeye ${path} failed (HTTP ${res.status}).`, 502);
        continue;
      }
      if (!res.ok || !body?.success) {
        const detail = body?.message ? `: ${body.message}` : ` (HTTP ${res.status})`;
        throw new BirdeyeError(`Birdeye ${path} request failed${detail}`, res.status >= 400 && res.status < 500 ? 400 : 502);
      }
      shared.ok();
      return body.data;
    }
    throw last || new BirdeyeError(`Birdeye ${path} failed.`, 502);
  };
  return ctx;
}
