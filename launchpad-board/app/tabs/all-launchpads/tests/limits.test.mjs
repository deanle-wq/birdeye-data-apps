// A URL alone never starts a live build; a POST does, within the visitor's hourly limit; every build
// stops at its call cap. Offline: `fetch` is stubbed, so no request leaves the machine.
process.env.RADAR_REGISTRIES = "none";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import radar, { limits } from "../api/radar.mjs";
import { capped } from "../api/_lib/birdeye.mjs";
import { DAY, clearCaches, createBuild } from "../api/_lib/radar.mjs";
import { call } from "./helpers.mjs";

const realFetch = globalThis.fetch;
let fetched = 0;
function stubFetch() {
  fetched = 0;
  // every Birdeye call is refused, as with a bad key: a started build ends at its first call
  globalThis.fetch = async () => { fetched += 1; return new Response(JSON.stringify({ success: false }), { status: 401 }); };
}
function withKey(fn) {
  return async () => {
    const saved = process.env.BIRDEYE_API_KEY;
    process.env.BIRDEYE_API_KEY = "test-key-not-real";
    stubFetch();
    try { await fn(); } finally {
      globalThis.fetch = realFetch;
      if (saved) process.env.BIRDEYE_API_KEY = saved; else delete process.env.BIRDEYE_API_KEY;
    }
  };
}

test("a link never starts a live build: GET answers 409 not_started with no call", withKey(async () => {
  for (const query of [{ preset: "solana", live: "1" }, { chain: "solana", days: "7" }, { chain: "solana", days: "30" }]) {
    const r = await call(radar, query);
    assert.equal(r.status, 409, JSON.stringify(query));
    assert.equal(r.body.status, "not_started");
    assert.match(r.body.error, /does not start a live build/);
    assert.equal(r.body.limits.maxDays, 30);
    assert.ok(r.body.limits.maxCalls >= 100);
  }
  assert.equal(fetched, 0, "no Birdeye call");
  assert.equal((await call(radar, { preset: "solana" })).status, 200, "the saved preset still opens");
}));

test("a POST starts the build; the visitor's hourly limit for large jobs applies", withKey(async () => {
  const headers = { "x-forwarded-for": "203.0.113.7" };
  const empty = await call(radar, {}, { method: "POST", body: {}, headers });
  assert.equal(empty.status, 400);
  const statuses = [];
  for (let i = 1; i <= 7; i++) {
    const r = await call(radar, {}, { method: "POST", body: { chain: "solana", days: String(i) }, headers });
    statuses.push(r.status);
  }
  // six builds start (and end at once on the refused key); the seventh is refused before any call
  assert.deepEqual(statuses.slice(0, 6).map((s) => s !== 429), [true, true, true, true, true, true], statuses.join(","));
  assert.equal(statuses[6], 429);
  assert.ok(fetched > 0);
  const range = await call(radar, {}, { method: "POST", body: { chain: "solana", days: "31" }, headers: { "x-forwarded-for": "203.0.113.8" } });
  assert.equal(range.status, 400, "the 30-day range cap holds for a POST too");
}));

test("other methods are refused", async () => {
  assert.equal((await call(radar, {}, { method: "DELETE" })).status, 405);
});

test("RADAR_MAX_CALLS is read on the server and floored at 100", () => {
  process.env.RADAR_MAX_CALLS = "5";
  assert.equal(limits().maxCalls, 100);
  process.env.RADAR_MAX_CALLS = "2500";
  assert.equal(limits().maxCalls, 2500);
  delete process.env.RADAR_MAX_CALLS;
  assert.equal(limits().maxCalls, 8000);
});

test("a build stops at its call cap with a readable error", async () => {
  clearCaches();
  const profile = JSON.parse(readFileSync(new URL("../presets/chains/solana.json", import.meta.url)));
  let n = 0;
  const client = {
    async get(path) {
      n += 1;
      if (path === "/defi/v3/token/meme/list") return { items: [], has_next: false };
      return { items: [] };
    },
    async post() { n += 1; return {}; },
    calls: () => n,
    cu: () => n * 30,
  };
  const now = Math.floor(Date.now() / 1000);
  const today0 = now - (now % DAY);
  const cfg = { chain: "solana", profile, from: today0 - 30 * DAY, to: today0 - DAY, key: "cap" };
  const build = createBuild(cfg, capped(client, 20), { now, registryEnv: "none" });
  let status;
  for (let i = 0; i < 50; i++) {
    status = await build.step(10_000);
    if (status.status !== "building") break;
  }
  assert.equal(status.status, "error");
  assert.equal(status.error.status, 422);
  assert.match(status.error.message, /cap of 20 Birdeye calls/);
  assert.ok(n <= 20, `${n} calls`);
});
