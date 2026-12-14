import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { BirdeyeClient } from "../src/server/birdeye/client";
import { cached, cachedResults } from "../src/server/services/cache";
import { TtlLru } from "../src/server/ttl-lru";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  delete process.env.CACHE_MAX_ENTRIES;
  delete process.env.CACHE_TTL_SECONDS;
});

test("the LRU drops the least recently used entry past its size", () => {
  const cache = new TtlLru<string>(() => 3);
  for (const key of ["a", "b", "c"]) cache.set(key, key, 60_000, 0);
  assert.equal(cache.get("a", 1), "a", "a hit makes a the newest");
  cache.set("d", "d", 60_000, 2);
  assert.equal(cache.size, 3);
  assert.equal(cache.get("b", 3), undefined, "b was the oldest");
  assert.equal(cache.get("a", 3), "a");
  assert.equal(cache.get("d", 3), "d");
});

test("entries expire after their TTL, and a TTL of 0 stores nothing", () => {
  const cache = new TtlLru<string>(() => 10);
  cache.set("a", "a", 1_000, 0);
  assert.equal(cache.get("a", 999), "a");
  assert.equal(cache.get("a", 1_000), undefined);
  assert.equal(cache.size, 0, "the expired entry is gone");
  cache.set("b", "b", 0, 0);
  assert.equal(cache.size, 0);
});

test("the Birdeye response cache stays at CACHE_MAX_ENTRIES across many tokens", async () => {
  process.env.CACHE_MAX_ENTRIES = "5";
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response(JSON.stringify({ data: { value: 1 } }), { status: 200 });
  }) as typeof fetch;
  const client = new BirdeyeClient("cacheBoundKey0123456789abcdef");
  const mints = Array.from({ length: 40 }, (_, i) => `BoundMint${String(i).padStart(3, "0")}11111111111111111111111111`);
  for (const mint of mints) await client.tokenPrice(mint);
  assert.equal(calls, 40);
  assert.equal(BirdeyeClient.cachedResponses(), 5);
  await client.tokenPrice(mints[39]);
  assert.equal(calls, 40, "a recent token is still cached");
  await client.tokenPrice(mints[0]);
  assert.equal(calls, 41, "the oldest token was dropped and is fetched again");
});

test("the built-result cache is bounded too", async () => {
  process.env.CACHE_MAX_ENTRIES = "5";
  for (let i = 0; i < 60; i += 1) await cached("resultKey", `chart:${i}`, async () => i);
  assert.equal(cachedResults(), 20, "a fifth of CACHE_MAX_ENTRIES, at least 20");
  let built = 0;
  await cached("resultKey", "chart:59", async () => (built += 1));
  assert.equal(built, 0, "the newest result is served from the cache");
});
