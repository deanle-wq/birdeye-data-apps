import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { NextResponse } from "next/server";
import { resolveApiKey, upstreamError } from "../src/server/api-key";
import { BirdeyeClient, BirdeyeError } from "../src/server/birdeye/client";

const KEY_A = "serverKeyA0123456789abcdef";
const KEY_B = "serverKeyB0123456789abcdef";
const originalFetch = globalThis.fetch;
const savedKey = process.env.BIRDEYE_API_KEY;

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (savedKey === undefined) delete process.env.BIRDEYE_API_KEY;
  else process.env.BIRDEYE_API_KEY = savedKey;
});

test("the key comes from the server environment only", () => {
  process.env.BIRDEYE_API_KEY = KEY_A;
  assert.deepEqual(resolveApiKey(), { key: KEY_A, source: "server" });
});

test("no server key gives a clear 503 that names the variable", async () => {
  delete process.env.BIRDEYE_API_KEY;
  const missing = resolveApiKey();
  assert.ok(missing instanceof NextResponse);
  assert.equal(missing.status, 503);
  const body = await missing.json() as { code: string; error: string };
  assert.equal(body.code, "api_key_required");
  assert.match(body.error, /BIRDEYE_API_KEY/);
  assert.match(body.error, /app\/\.env/);
  assert.match(body.error, /Vercel/);
});

test("a key Birdeye rejects becomes an actionable 401", async () => {
  const response = upstreamError(new BirdeyeError("Birdeye 401: invalid key", 401, "/defi/price"), "failed");
  assert.equal(response.status, 401);
  assert.equal((await response.json()).code, "api_key_rejected");
});

test("cached Birdeye responses never cross from one key to another", async () => {
  process.env.CACHE_TTL_SECONDS = "300";
  const seen: string[] = [];
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    seen.push(new Headers(init?.headers).get("x-api-key") ?? "");
    return new Response(JSON.stringify({ data: { value: 1 } }), { status: 200 });
  }) as typeof fetch;
  const mint = "CacheIsolationMint1111111111111111111111111";
  await new BirdeyeClient(KEY_A).tokenPrice(mint);
  await new BirdeyeClient(KEY_A).tokenPrice(mint);
  await new BirdeyeClient(KEY_B).tokenPrice(mint);
  assert.deepEqual(seen, [KEY_A, KEY_B], "same key reuses the cache, a different key fetches its own");
});
