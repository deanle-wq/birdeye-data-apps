import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { NextRequest } from "next/server";
import { proxy } from "../src/proxy";
import { guard } from "../src/server/guard";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const name of ["RATE_LIMIT_PER_MINUTE", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "APP_ACCESS_KEY", "SITE_PASSWORD", "VERCEL"]) delete process.env[name];
});

function request(ip: string, headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/replay", { headers: { "x-forwarded-for": ip, ...headers } });
}

test("rate limit caps one address per minute and leaves others alone", async () => {
  process.env.RATE_LIMIT_PER_MINUTE = "3";
  for (let i = 0; i < 3; i += 1) assert.equal(await guard(request("1.1.1.1"), "test"), null);
  const blocked = await guard(request("1.1.1.1"), "test");
  assert.equal(blocked?.status, 429);
  assert.equal(blocked?.headers.get("retry-after"), "60");
  assert.equal(await guard(request("2.2.2.2"), "test"), null);
  process.env.RATE_LIMIT_PER_MINUTE = "0";
  assert.equal(await guard(request("1.1.1.1"), "test"), null, "0 disables the limit");
});

test("a Vercel deploy with a key and no protection answers 503 until one is set", async () => {
  const key = process.env.BIRDEYE_API_KEY;
  process.env.BIRDEYE_API_KEY = "placeholder";
  try {
    assert.equal(await guard(request("6.6.6.6"), "open"), null, "a local run needs nothing");
    process.env.VERCEL = "1";
    const closed = await guard(request("6.6.6.6"), "open");
    assert.equal(closed?.status, 503);
    assert.match(((await closed?.json()) as { error: string }).error, /UPSTASH_REDIS_REST_URL.*APP_ACCESS_KEY.*SITE_PASSWORD/);
    process.env.SITE_PASSWORD = "x";
    assert.equal(await guard(request("6.6.6.6"), "open"), null, "SITE_PASSWORD is enough");
    delete process.env.SITE_PASSWORD;
    process.env.APP_ACCESS_KEY = "x";
    assert.equal((await guard(request("6.6.6.6"), "open"))?.status, 401, "APP_ACCESS_KEY is enough");
  } finally {
    if (key === undefined) delete process.env.BIRDEYE_API_KEY;
    else process.env.BIRDEYE_API_KEY = key;
  }
});

test("with Upstash set, every instance reads one shared count", async () => {
  process.env.RATE_LIMIT_PER_MINUTE = "2";
  process.env.UPSTASH_REDIS_REST_URL = "https://upstash.example/";
  process.env.UPSTASH_REDIS_REST_TOKEN = "token";
  // One counter stands in for Redis: whatever instance asks, it sees the same total.
  const redis = new Map<string, number>();
  const calls: Array<{ url: string; auth: string | null; body: unknown }> = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as string[][];
    calls.push({ url: String(input), auth: new Headers(init?.headers).get("authorization"), body });
    const key = body[0][1];
    redis.set(key, (redis.get(key) ?? 0) + 1);
    return new Response(JSON.stringify([{ result: redis.get(key) }, { result: 1 }]), { status: 200 });
  }) as typeof fetch;
  // A count another instance already made.
  redis.set("birdeye-replayer:shared:3.3.3.3", 2);
  assert.equal((await guard(request("3.3.3.3"), "shared"))?.status, 429, "the third request in the minute is refused, though this instance saw none");
  assert.equal(await guard(request("4.4.4.4"), "shared"), null);
  assert.equal(calls[0].url, "https://upstash.example/pipeline");
  assert.equal(calls[0].auth, "Bearer token");
  assert.deepEqual(calls[0].body, [["INCR", "birdeye-replayer:shared:3.3.3.3"], ["EXPIRE", "birdeye-replayer:shared:3.3.3.3", "60", "NX"]]);
});

test("an Upstash outage falls back to this instance's own count", async () => {
  process.env.RATE_LIMIT_PER_MINUTE = "1";
  process.env.UPSTASH_REDIS_REST_URL = "https://upstash.example";
  process.env.UPSTASH_REDIS_REST_TOKEN = "token";
  globalThis.fetch = (async () => {
    throw new Error("down");
  }) as typeof fetch;
  assert.equal(await guard(request("5.5.5.5"), "outage"), null);
  assert.equal((await guard(request("5.5.5.5"), "outage"))?.status, 429);
});

test("APP_ACCESS_KEY makes the API private", async () => {
  process.env.APP_ACCESS_KEY = "team-key";
  const missing = await guard(request("6.6.6.6"), "private");
  assert.equal(missing?.status, 401);
  assert.equal((await missing!.json()).code, "app_key_required");
  assert.equal((await guard(request("6.6.6.6", { "x-app-key": "nope" }), "private"))?.status, 401);
  assert.equal(await guard(request("6.6.6.6", { "x-app-key": "team-key" }), "private"), null);
  delete process.env.APP_ACCESS_KEY;
  assert.equal(await guard(request("6.6.6.6"), "private"), null, "off by default");
});

test("an empty RATE_LIMIT_PER_MINUTE keeps the default limit", async () => {
  process.env.RATE_LIMIT_PER_MINUTE = "";
  for (let i = 0; i < 20; i++) assert.equal(await guard(request("7.7.7.7"), "empty"), null);
  assert.equal((await guard(request("7.7.7.7"), "empty"))?.status, 429);
});

test("a Vercel request is recognised without the VERCEL variable", async () => {
  process.env.BIRDEYE_API_KEY ??= "test-only";
  const response = await guard(request("8.8.4.4", { "x-vercel-id": "sin1::abc" }), "vercel-header");
  assert.equal(response?.status, 503);
  assert.equal((await response!.json()).code, "deploy_unprotected");
});

test("site password is off by default and enforced when set", () => {
  assert.notEqual(proxy(new NextRequest("http://localhost/")).status, 401);
  process.env.SITE_PASSWORD = "birdeye";
  assert.equal(proxy(new NextRequest("http://localhost/")).status, 401);
  const wrong = new NextRequest("http://localhost/", { headers: { authorization: `Basic ${btoa("team:nope")}` } });
  assert.equal(proxy(wrong).status, 401);
  const right = new NextRequest("http://localhost/", { headers: { authorization: `Basic ${btoa("team:birdeye")}` } });
  assert.notEqual(proxy(right).status, 401);
});

test("after ten different wrong access keys an address gets 429, the right key too", async () => {
  process.env.APP_ACCESS_KEY = "team-key";
  const ask = (ip: string, key: string) => guard(request(ip, { "x-app-key": key }), "private");
  for (let i = 0; i < 10; i += 1) assert.equal((await ask("8.8.8.8", `guess-${i}`))?.status, 401);
  assert.equal((await ask("8.8.8.8", "guess-10"))?.status, 429);
  assert.equal((await ask("8.8.8.8", "team-key"))?.status, 429);
  assert.equal(await ask("9.9.9.9", "team-key"), null, "other addresses are not affected");
  for (let i = 0; i < 15; i += 1) assert.equal((await ask("9.9.9.1", "old-key"))?.status, 401, "one saved key repeated does not lock");
  assert.equal(await ask("9.9.9.1", "team-key"), null);
});

test("an access key with accented letters is reported", async () => {
  process.env.APP_ACCESS_KEY = "mậtkhẩu";
  const answer = await guard(request("9.9.9.2"), "private");
  assert.equal(answer?.status, 503);
  assert.match(((await answer?.json()) as { error: string }).error, /non-ASCII/);
});

test("on an open deploy the shared limit must work: off or unreadable answers 503", async () => {
  const key = process.env.BIRDEYE_API_KEY;
  process.env.BIRDEYE_API_KEY = "placeholder";
  process.env.VERCEL = "1";
  process.env.UPSTASH_REDIS_REST_URL = "https://upstash.example";
  process.env.UPSTASH_REDIS_REST_TOKEN = "wrong";
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: "WRONGPASS" }), { status: 401 })) as typeof fetch;
  try {
    const rejected = await guard(request("9.9.9.3"), "open");
    assert.equal(rejected?.status, 503);
    assert.equal(((await rejected?.json()) as { code: string }).code, "limit_unavailable");
    process.env.RATE_LIMIT_PER_MINUTE = "0";
    const off = await guard(request("9.9.9.4"), "open");
    assert.equal(((await off?.json()) as { code: string }).code, "deploy_unprotected");
    delete process.env.RATE_LIMIT_PER_MINUTE;
    process.env.SITE_PASSWORD = "x";
    assert.equal(await guard(request("9.9.9.5"), "open"), null, "a password protects the deploy, so the count falls back");
  } finally {
    if (key === undefined) delete process.env.BIRDEYE_API_KEY;
    else process.env.BIRDEYE_API_KEY = key;
  }
});
