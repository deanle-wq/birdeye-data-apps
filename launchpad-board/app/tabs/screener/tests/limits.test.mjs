// A link never starts a screen of your own; a POST does, within the visitor's hourly limit; a missing
// OTC list is named. Offline: `fetch` is stubbed.
process.env.OTC_API_URL = "http://127.0.0.1:9/api"; // nothing listens there: OTC's list "does not answer"
import { test } from "node:test";
import assert from "node:assert/strict";
import { call } from "./helpers.mjs";

const { default: screen, limits } = await import("../api/screen.mjs");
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
        return Response.json({ success: true, data: { items: [{ address: `So${birdeyeCalls}`, symbol: "T", market_cap: 2e5, price: 1, holder: 500, trade_24h_count: 900, unique_wallet_24h: 300, last_trade_unix_time: Math.floor(Date.now() / 1000), volume_24h_usd: 1e5 }], has_next: false } });
      }
      return realFetch(url, init);
    };
    try { await fn(); } finally {
      globalThis.fetch = realFetch;
      if (saved) process.env.BIRDEYE_API_KEY = saved; else delete process.env.BIRDEYE_API_KEY;
    }
  };
}

const own = { universe: "birdeye", chain: "base", min_holders: "100" };

test("a link never starts a screen of your own: GET answers 409 with no call", withStub(async () => {
  const r = await call(screen, own);
  assert.equal(r.status, 409);
  assert.equal(r.body.status, "not_started");
  assert.equal(r.body.limits.maxCalls, limits().maxCalls);
  assert.equal(birdeyeCalls, 0);
}));

test("a POST runs it; the visitor's hourly limit for large jobs applies", withStub(async () => {
  const headers = { "x-forwarded-for": "203.0.113.10" };
  const statuses = [];
  for (let i = 1; i <= 7; i++) {
    const r = await call(screen, {}, { method: "POST", body: { ...own, top: String(i) }, headers });
    statuses.push(r.status);
  }
  assert.ok(statuses.slice(0, 6).every((s) => s === 200), statuses.join(","));
  assert.equal(statuses[6], 429);
  assert.ok(birdeyeCalls <= 6 * 5);
}));

test("OTC's list down: the otc preset names the missing source", withStub(async () => {
  const r = await call(screen, { universe: "otc", chain: "solana" });
  assert.equal(r.status, 502);
  assert.match(r.body.error, /Missing source: OTC's public coin list \(127\.0\.0\.1:9\) did not answer/);
  assert.equal(birdeyeCalls, 0);
}));
