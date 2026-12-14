// A link never starts a scan of your own; a POST does, within the visitor's hourly limit; every build
// stops at its call cap; a missing third-party source is named. Offline: `fetch` is stubbed.
process.env.OTC_API_URL = "http://127.0.0.1:9/api"; // nothing listens there: OTC's list "does not answer"
process.env.ARC_RPC_URL = "http://127.0.0.1:9";
import { test } from "node:test";
import assert from "node:assert/strict";
import { call } from "./helpers.mjs";

const { default: board, limits } = await import("../api/board.mjs");
const realFetch = globalThis.fetch;
let birdeyeCalls = 0;

function withStub(fn) {
  return async () => {
    const saved = process.env.BIRDEYE_API_KEY;
    process.env.BIRDEYE_API_KEY = "test-key-not-real";
    birdeyeCalls = 0;
    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith("https://public-api.birdeye.so")) {
        birdeyeCalls += 1;
        const u = new URL(url);
        if (u.pathname === "/defi/v3/token/list") {
          const offset = Number(u.searchParams.get("offset"));
          // B20-style addresses (0xb200…), so the b20 preset finds them
          const items = Array.from({ length: 100 }, (_, i) => ({ address: `0xb200000000000000${(offset + i + 1).toString(16).padStart(24, "0")}`, symbol: `T${offset + i}`, volume_24h_usd: 1e6 - offset - i }));
          return Response.json({ success: true, data: { items } });
        }
        return Response.json({ success: true, data: {} });
      }
      return realFetch(url, init); // OTC and Arc go to the dead local port
    };
    try { await fn(); } finally {
      globalThis.fetch = realFetch;
      if (saved) process.env.BIRDEYE_API_KEY = saved; else delete process.env.BIRDEYE_API_KEY;
    }
  };
}

const own = { list: "addresses", chain: "base", addresses: "0x1111111111111111111111111111111111111111" };

test("a link never starts a config of your own: GET answers 409 with no call", withStub(async () => {
  const r = await call(board, own);
  assert.equal(r.status, 409);
  assert.equal(r.body.status, "not_started");
  assert.equal(r.body.limits.maxCalls, limits().maxCalls);
  assert.equal(birdeyeCalls, 0);
}));

test("a POST builds it; the visitor's hourly limit for large jobs applies", withStub(async () => {
  const headers = { "x-forwarded-for": "203.0.113.9" };
  const statuses = [];
  for (let i = 1; i <= 7; i++) {
    const r = await call(board, {}, { method: "POST", body: { ...own, max_tokens: String(10 + i) }, headers });
    statuses.push(r.status);
  }
  assert.ok(statuses.slice(0, 6).every((s) => s !== 429), statuses.join(","));
  assert.equal(statuses[6], 429);
}));

test("a preset still builds on a GET, and a GET never bypasses the cache", withStub(async () => {
  const b20 = { list: "token_list", chain: "base", prefixes: "0xb200000000000000,0xb201000000000000", pages: "10", vol_floor: "250", max_tokens: "300", type_rules: "0xb201:Stablecoin", default_type: "Asset" };
  const first = await call(board, b20);
  assert.equal(first.status, 200, first.body?.error);
  assert.equal(first.body.tokens.length, 300);
  const calls = birdeyeCalls;
  assert.ok(calls > 0 && calls <= limits().maxCalls);
  const again = await call(board, { ...b20, refresh: "1" });
  assert.equal(again.status, 200);
  assert.equal(birdeyeCalls, calls, "served from the cache: no new call");
  // the same config with one field changed is not a preset: refused on a GET
  assert.equal((await call(board, { ...b20, max_tokens: "299" })).status, 409);
}));

test("the largest token_list scan stays under the call cap", withStub(async () => {
  // 10 pages of 100 with no prefix match would be 10 calls; pricing 100 addresses is 10 more: under the cap
  const r = await call(board, {}, { method: "POST", body: { list: "token_list", chain: "base", prefixes: "0xffff", pages: "10", vol_floor: "0", max_tokens: "300" } });
  assert.ok(birdeyeCalls <= limits().maxCalls, `${birdeyeCalls} calls`);
  assert.ok([200, 404].includes(r.status), r.body?.error);
}));

test("OTC's list down: the otc preset names the missing source", withStub(async () => {
  const r = await call(board, { list: "public_list", chain: "solana", provider: "otc", max_tokens: "100" });
  assert.equal(r.status, 502);
  assert.match(r.body.error, /Missing source: OTC's public coin list \(127\.0\.0\.1:9\) did not answer/);
}));

test("Arc's RPC down: the argus preset names the missing source", withStub(async () => {
  const r = await call(board, { list: "token_list", chain: "arc", prefixes: "", verify: "argus", pages: "10", vol_floor: "0", max_tokens: "300", type_rules: "", default_type: "Token" });
  assert.equal(r.status, 502);
  assert.match(r.body.error, /Missing source: Arc's RPC \(127\.0\.0\.1:9\) did not answer/);
}));
