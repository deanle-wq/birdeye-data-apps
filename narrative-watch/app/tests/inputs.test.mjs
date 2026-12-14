// Inputs that were never presets: a busy keyword, a keyword with no match, and inputs the route must refuse.
import { test } from "node:test";
import assert from "node:assert/strict";
import snapshot from "../api/snapshot.mjs";
import { call, hasKey } from "./helpers.mjs";

const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };
const hoursAgo = (h) => new Date(Date.now() - h * 3600_000).toISOString();

test("busy keyword over the last 2 hours (Solana, no baseline) counts matches; each request keeps its own title", live, async () => {
  const input = { keywords: "pepe,trump", start: hoursAgo(2), baseline_days: "0", chains: "solana" };
  const r = await call(snapshot, {}, { method: "POST", body: { ...input, title: "Pepe Watch", event: "the listing" } });
  assert.equal(r.status, 200, r.body?.error);
  assert.ok(r.body.totals.launches_after > 100, "launches read");
  assert.equal(r.body.themes.length, 2);
  assert.equal(r.body.config.copy.title, "Pepe Watch");
  assert.ok(r.body.meta.call_cap > 0 && r.body.meta.calls_used > 0, "the census reports its call cap");
  // the same census, asked for with other wording: the wording is the request's, not the first visitor's
  const other = await call(snapshot, { ...input, title: "Trump Watch" });
  assert.equal(other.status, 200, other.body?.error);
  assert.equal(other.body.config.copy.title, "Trump Watch");
  assert.equal(other.body.config.copy.event, "the start");
  const plain = await call(snapshot, input);
  assert.equal(plain.body.config.copy.title, "Narrative Watch");
});

test("keyword with no match returns zeros, not an error", live, async () => {
  const r = await call(snapshot, {}, { method: "POST", body: { keywords: "zzqxvjk", start: hoursAgo(1), baseline_days: "0", chains: "solana" } });
  assert.equal(r.status, 200, r.body?.error);
  assert.equal(r.body.totals.themed_after, 0);
  assert.equal(r.body.rows.length, 0);
});

test("a URL alone never starts a custom census: GET answers 409 until a POST starts it", async () => {
  const r = await call(snapshot, { keywords: "nevercounted", start: hoursAgo(1), baseline_days: "0", chains: "solana" });
  assert.equal(r.status, 409);
  assert.equal(r.body.needs_start, true);
  assert.match(r.body.error, /Press Count/);
  assert.equal(r.headers["cache-control"], "no-store");
  assert.equal((await call(snapshot, { keywords: "pepe", start: hoursAgo(1) }, { method: "DELETE" })).status, 405);
});

test("starting a custom census is limited per visitor (heavy guard)", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY; // no Birdeye call: each start stops at the missing key after the guard
  try {
    const headers = { "x-forwarded-for": "203.0.113.7" };
    const statuses = [];
    for (let i = 0; i < 7; i++) {
      const r = await call(snapshot, {}, { method: "POST", headers, body: { keywords: `heavy${i}`, start: hoursAgo(1), baseline_days: "0", chains: "solana" } });
      statuses.push(r.status);
    }
    assert.deepEqual(statuses, [503, 503, 503, 503, 503, 503, 429]);
    // presets stay plain GETs, outside the large-job limit
    assert.equal((await call(snapshot, { preset: "kimchi" }, { headers })).status, 503);
  } finally {
    if (saved) process.env.BIRDEYE_API_KEY = saved;
  }
});

test("bad inputs are refused with a message before any API call", async () => {
  const cases = [
    [{ keywords: " , ", start: hoursAgo(1) }, /keyword/],
    [{ keywords: "a", start: hoursAgo(1) }, /2 to 40/],
    [{ keywords: "pepe", start: "yesterday" }, /not a date/],
    [{ keywords: "pepe", start: new Date(Date.now() + 3600_000).toISOString() }, /future/],
    [{ keywords: "pepe", start: hoursAgo(24 * 9) }, /last 7 days/],
    [{ keywords: "pepe", start: hoursAgo(1), chains: "ethereum" }, /chains/],
    [{ keywords: "pepe", start: hoursAgo(1), baseline_days: "5" }, /baseline_days/],
    [{ preset: "nope" }, /Unknown preset/],
  ];
  for (const [query, message] of cases) {
    const r = await call(snapshot, query);
    assert.equal(r.status, 400, JSON.stringify(query));
    assert.match(r.body.error, message);
  }
});

test("missing key gives a clear 503", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  try {
    const r = await call(snapshot, { preset: "kimchi" });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /BIRDEYE_API_KEY/);
  } finally {
    if (saved) process.env.BIRDEYE_API_KEY = saved;
  }
});

test("BNB Chain only, 5 days back, with nothing but the Birdeye key", live, async () => {
  const input = { keywords: "dog,cat", start: hoursAgo(5 * 24), baseline_days: "0", chains: "bsc" };
  let r = await call(snapshot, {}, { method: "POST", body: input });
  for (let i = 0; i < 20 && r.status === 200 && !r.body.meta.caught_up; i++) r = await call(snapshot, input);
  assert.equal(r.status, 200, r.body?.error);
  assert.equal(r.body.meta.caught_up, true);
  assert.deepEqual(r.body.meta.chain_errors, {});
  assert.equal(r.body.meta.bsc_source, "birdeye");
  assert.ok(r.body.totals.launches_after > 5_000, `launches read: ${r.body.totals.launches_after}`);
  assert.ok(r.body.totals.themed_after > 0);
});
