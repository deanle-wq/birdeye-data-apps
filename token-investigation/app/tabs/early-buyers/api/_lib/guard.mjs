// Request limits for this app's API, so visitors cannot spend the Birdeye key without limit.
// - Every API request: RATE_LIMIT_PER_MIN per client IP per minute (default 60).
// - Expensive jobs (a census, a deep scan, a live rebuild) call guard(..., { heavy: true }):
//   HEAVY_LIMIT_PER_HOUR per client IP per hour (default 6).
// - Counts are shared across server instances when UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN
//   are set (Upstash Redis REST); otherwise each instance counts on its own.
// - APP_ACCESS_KEY, when set, must be sent in the x-app-key header (a private deploy); the page asks for it (access.js).
//   Answers of a private deploy are marked "private, no-store", so no shared cache hands them to someone without the key.
//   An address that sends more than WRONG_KEY_LIMIT different keys in 15 minutes gets 429.
//   The key must be plain ASCII (letters, digits, symbols): a browser cannot send anything else in a header.
// Local runs (no x-forwarded-for header, loopback address) are not limited.

import { createHash } from "node:crypto";

const memory = new Map();
const tried = new Map();
const PER_MIN = Number(process.env.RATE_LIMIT_PER_MIN) || 60;
export const HEAVY_PER_HOUR = Number(process.env.HEAVY_LIMIT_PER_HOUR) || 6;
const WRONG_KEYS = Number(process.env.WRONG_KEY_LIMIT) || 10;
const WRONG_WINDOW = 15 * 60;
const PLAIN = /^[\x20-\x7e]*$/;

function clientIp(request) {
  const headers = request.headers || {};
  const forwarded = String(headers["x-forwarded-for"] || "").split(",")[0].trim();
  if (forwarded) return forwarded;
  const real = String(headers["x-real-ip"] || "").trim();
  if (real) return real;
  return null; // local run
}

async function count(key, windowSeconds) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) {
    try {
      const res = await fetch(`${url.replace(/\/$/, "")}/pipeline`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify([["INCR", key], ["EXPIRE", key, String(windowSeconds), "NX"]]),
        signal: AbortSignal.timeout(2000),
      });
      const out = await res.json();
      const n = Number(out?.[0]?.result);
      if (Number.isFinite(n)) return n;
    } catch { /* fall back to this instance's memory */ }
  }
  const now = Date.now();
  const slot = memory.get(key);
  if (!slot || slot.until < now) {
    if (memory.size > 20_000) for (const [k, v] of memory) if (v.until < now) memory.delete(k);
    memory.set(key, { n: 1, until: now + windowSeconds * 1000 });
    return 1;
  }
  slot.n += 1;
  return slot.n;
}

/**
 * Remembers a key this address sent and returns how many different ones it has sent in the last 15 minutes.
 * The value is stored before it is compared, so guesses fired at once cannot slip past the count.
 */
async function keysTried(ip, value) {
  const id = `keys:${ip}`;
  const digest = createHash("sha256").update(value).digest("hex").slice(0, 32);
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) {
    try {
      const res = await fetch(`${url.replace(/\/$/, "")}/pipeline`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify([["SADD", id, digest], ["EXPIRE", id, String(WRONG_WINDOW), "NX"], ["SCARD", id]]),
        signal: AbortSignal.timeout(2000),
      });
      const out = await res.json();
      const n = Number(out?.[2]?.result);
      if (Number.isFinite(n)) return n;
    } catch { /* fall back to this instance's memory */ }
  }
  const now = Date.now();
  let slot = tried.get(id);
  if (!slot || slot.until < now) {
    if (tried.size > 5000) for (const [k, v] of tried) if (v.until < now) tried.delete(k);
    slot = { values: new Set(), until: now + WRONG_WINDOW * 1000 };
    tried.set(id, slot);
  }
  if (slot.values.size <= WRONG_KEYS) slot.values.add(digest);
  return slot.values.size;
}

function refuse(response, status, body) {
  response.setHeader?.("Cache-Control", "no-store");
  response.status(status).json(body);
  return false;
}

/** A private deploy: whatever cache header the route asks for later, no shared cache may keep the answer. */
function keepPrivate(response) {
  const set = response.setHeader?.bind(response);
  if (!set) return;
  response.setHeader = (name, value) => set(name, /^((vercel-)?cdn-)?cache-control$/i.test(name) ? "private, no-store" : value);
  set("Cache-Control", "private, no-store");
}

/** true when the request may go on; otherwise it has answered 401, 429 or 503. */
export async function guard(request, response, { heavy = false } = {}) {
  const required = process.env.APP_ACCESS_KEY;
  const headers = request.headers || {};
  const ip = clientIp(request);
  if (required) {
    if (!PLAIN.test(required)) {
      return refuse(response, 503, { error: "APP_ACCESS_KEY has accented or other non-ASCII characters, which a browser cannot send. Set it to plain letters, digits and symbols, then redeploy." });
    }
    const supplied = headers["x-app-key"];
    if (supplied && ip && (await keysTried(ip, String(supplied))) > WRONG_KEYS) {
      response.setHeader?.("Retry-After", String(WRONG_WINDOW));
      return refuse(response, 429, { error: "Too many wrong access keys from this address. Wait 15 minutes and try again." });
    }
    if (supplied !== required) {
      return refuse(response, 401, { code: "app_key_required", error: "This deployment is private: send its access key in the x-app-key header (on the app's page, reload to be asked for it)." });
    }
    keepPrivate(response);
  }
  if (!ip) return true;
  const windowSeconds = heavy ? 3600 : 60;
  const limit = heavy ? HEAVY_PER_HOUR : PER_MIN;
  const n = await count(`${heavy ? "heavy" : "req"}:${ip}`, windowSeconds);
  if (n > limit) {
    response.setHeader?.("Retry-After", String(windowSeconds));
    response.setHeader?.("Cache-Control", "no-store");
    response.status(429).json({ error: heavy
      ? `This starts a large job and is limited to ${limit} an hour per visitor. Try again later, or use a preset.`
      : `Too many requests (over ${limit} a minute). Wait a minute and try again.` });
    return false;
  }
  return true;
}

/**
 * A named allowance per visitor, e.g. identity batches an hour: true when the request may go on;
 * otherwise it has answered 429 with `message`. Shared through Upstash like the limits above; local runs are not limited.
 */
export async function allowance(request, response, { name, limit, windowSeconds = 3600, message }) {
  const ip = clientIp(request);
  if (!ip) return true;
  const n = await count(`${name}:${ip}`, windowSeconds);
  if (n > limit) {
    response.setHeader?.("Retry-After", String(windowSeconds));
    response.setHeader?.("Cache-Control", "no-store");
    response.status(429).json({ error: message });
    return false;
  }
  return true;
}
