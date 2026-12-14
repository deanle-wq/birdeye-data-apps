import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

/**
 * Request limits for the routes that spend Birdeye compute units, so visitors
 * cannot spend the key without limit (the BDS App Library's guard, for Next):
 * - RATE_LIMIT_PER_MINUTE requests per client IP per minute for each route
 *   (default 20; candles get 3x). 0 turns the limit off.
 * - Counts are shared across server instances when UPSTASH_REDIS_REST_URL and
 *   UPSTASH_REDIS_REST_TOKEN are set (Upstash Redis REST). Otherwise, or when
 *   Upstash does not answer within 2 s, each instance counts on its own.
 * - A Vercel deploy with a key must have the Upstash pair (with the limit on),
 *   APP_ACCESS_KEY or SITE_PASSWORD: with none of them every new instance would
 *   start a fresh count, so the routes answer 503 and say what to set. When
 *   Upstash is the only protection and it does not answer, they answer 503 too.
 * - APP_ACCESS_KEY, when set, must arrive in the x-app-key header; the page
 *   asks the visitor for it once (src/lib/api-client.ts). It must be plain ASCII.
 *   An address that sends more than WRONG_KEY_LIMIT (default 10) different keys in 15 minutes gets 429.
 * SITE_PASSWORD (src/proxy.ts) stays a separate, optional password for the whole site.
 */

export const ACCESS_KEY_HEADER = "x-app-key";
const WINDOW_SECONDS = 60;
const memory = new Map<string, { n: number; until: number }>();
const WRONG_WINDOW_SECONDS = 15 * 60;
const PLAIN = /^[\x20-\x7e]*$/;
const tried = new Map<string, { values: Set<string>; until: number }>();

export function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    || request.headers.get("x-real-ip")?.trim()
    || "local";
}

function sameSecret(supplied: string, expected: string): boolean {
  const a = createHash("sha256").update(supplied).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** Whether the limit is shared across instances (Upstash configured). */
export function sharedLimit(): boolean {
  return Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
}

function perMinute(): number {
  return Number(process.env.RATE_LIMIT_PER_MINUTE?.trim() || 20); // an empty setting is not "0" (off)
}

/** A deploy that spends the server's key and lets anyone in: only a shared limit can hold it. */
function openDeploy(request?: Request): boolean {
  // VERCEL is missing when a project hides its system variables; Vercel puts x-vercel-id on every request
  const deployed = Boolean(process.env.VERCEL || request?.headers.get("x-vercel-id"));
  return Boolean(deployed && process.env.BIRDEYE_API_KEY?.trim())
    && !process.env.APP_ACCESS_KEY?.trim()
    && !process.env.SITE_PASSWORD;
}

/** A public deploy that would spend the server's key with no shared limit: none configured, or the limit turned off. */
export function unprotectedDeploy(request?: Request): boolean {
  return openDeploy(request) && !(sharedLimit() && perMinute() > 0);
}

async function sharedCount(key: string): Promise<number | null> {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  try {
    const response = await fetch(`${url.replace(/\/$/, "")}/pipeline`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify([["INCR", key], ["EXPIRE", key, String(WINDOW_SECONDS), "NX"]]),
      cache: "no-store",
      signal: AbortSignal.timeout(2_000),
    });
    const out = (await response.json()) as Array<{ result?: unknown }>;
    const n = Number(out?.[0]?.result);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

function localCount(key: string): number {
  const now = Date.now();
  const slot = memory.get(key);
  if (!slot || slot.until <= now) {
    if (memory.size > 10_000) for (const [stale, entry] of memory) if (entry.until <= now) memory.delete(stale);
    memory.set(key, { n: 1, until: now + WINDOW_SECONDS * 1_000 });
    return 1;
  }
  slot.n += 1;
  return slot.n;
}

/**
 * Remembers a key this address sent and returns how many different ones it has sent in the last 15 minutes.
 * The value is stored before it is compared, so guesses fired at once cannot slip past the count.
 */
async function keysTried(ip: string, value: string, wrongLimit: number): Promise<number> {
  const id = `birdeye-replayer:keys:${ip}`;
  const digest = createHash("sha256").update(value).digest("hex").slice(0, 32);
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) {
    try {
      const response = await fetch(`${url.replace(/\/$/, "")}/pipeline`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify([["SADD", id, digest], ["EXPIRE", id, String(WRONG_WINDOW_SECONDS), "NX"], ["SCARD", id]]),
        cache: "no-store",
        signal: AbortSignal.timeout(2_000),
      });
      const out = (await response.json()) as Array<{ result?: unknown }>;
      const n = Number(out?.[2]?.result);
      if (Number.isFinite(n)) return n;
    } catch {
      // Fall back to this instance's memory.
    }
  }
  const now = Date.now();
  let slot = tried.get(id);
  if (!slot || slot.until <= now) {
    if (tried.size > 5_000) for (const [stale, entry] of tried) if (entry.until <= now) tried.delete(stale);
    slot = { values: new Set(), until: now + WRONG_WINDOW_SECONDS * 1_000 };
    tried.set(id, slot);
  }
  if (slot.values.size <= wrongLimit) slot.values.add(digest);
  return slot.values.size;
}

/**
 * null when the request may go on; otherwise the answer to send (401 without
 * the access key, 429 over the limit, 503 on an unprotected deploy). `bucket` names the route, so the chart
 * and wallet views keep separate budgets.
 */
export async function guard(request: Request, bucket: string, multiplier = 1): Promise<NextResponse | null> {
  if (unprotectedDeploy(request)) {
    return NextResponse.json(
      {
        error: "This deployment has a Birdeye key but nothing that protects it. In the Vercel project's Environment Variables set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN (shared request limit), or APP_ACCESS_KEY or SITE_PASSWORD, then redeploy.",
        code: "deploy_unprotected",
      },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
  const required = process.env.APP_ACCESS_KEY?.trim();
  if (required) {
    if (!PLAIN.test(required)) {
      return NextResponse.json(
        { error: "APP_ACCESS_KEY has accented or other non-ASCII characters, which a browser cannot send. Set it to plain letters, digits and symbols, then redeploy." },
        { status: 503, headers: { "cache-control": "no-store" } },
      );
    }
    const supplied = request.headers.get(ACCESS_KEY_HEADER)?.trim() ?? "";
    const wrongLimit = Number(process.env.WRONG_KEY_LIMIT) || 10;
    if (supplied && (await keysTried(clientIp(request), supplied, wrongLimit)) > wrongLimit) {
      return NextResponse.json(
        { error: "Too many wrong access keys from this address. Wait 15 minutes and try again." },
        { status: 429, headers: { "retry-after": String(WRONG_WINDOW_SECONDS), "cache-control": "no-store" } },
      );
    }
    if (!sameSecret(supplied, required)) {
      return NextResponse.json(
        { error: "This deployment is private. Enter its access key to use it.", code: "app_key_required" },
        { status: 401, headers: { "cache-control": "no-store" } },
      );
    }
  }
  const base = perMinute();
  if (!(base > 0)) return null;
  const limit = Math.max(1, Math.round(base * multiplier));
  const key = `birdeye-replayer:${bucket}:${clientIp(request)}`;
  const shared = await sharedCount(key);
  if (shared === null && openDeploy(request)) {
    return NextResponse.json(
      {
        error: "The shared request limit cannot be read: Upstash did not answer or rejected the values. Check UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN, or set APP_ACCESS_KEY or SITE_PASSWORD.",
        code: "limit_unavailable",
      },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
  const n = shared ?? localCount(key);
  if (n > limit) {
    return NextResponse.json(
      { error: `Too many requests from this address (over ${limit} a minute). Try again in a minute.` },
      { status: 429, headers: { "retry-after": String(WINDOW_SECONDS), "cache-control": "no-store" } },
    );
  }
  return null;
}
