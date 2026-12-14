// Inputs that were never presets: short live ranges, invalid ranges and chains, a missing key.
// Live builds need BIRDEYE_API_KEY and skip OTC's coin list (about 1,200 pages) and most candles to
// stay small (a one-day build is still about 900 calls). RADAR_TEST_FULL=1 adds a second range here
// and the full preset build in presets.test.mjs.
process.env.RADAR_REGISTRIES ??= "sapling,hooked";
process.env.RADAR_OHLCV_MAX_TOKENS ??= "10";
import { test } from "node:test";
import assert from "node:assert/strict";
import radar from "../api/radar.mjs";
import { otcPage } from "../api/_lib/providers/otc.mjs";
import { call, hasKey, untilReady } from "./helpers.mjs";

const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };
const DAY = 86_400_000;
const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
const today0 = Math.floor(Date.now() / DAY) * DAY;

test("bad inputs are rejected with a message, before any API call", async () => {
  const cases = [
    [{ chain: "solana", from: ymd(today0 - 45 * DAY) }, /30 days/],
    [{ chain: "solana", from: ymd(today0 - 2 * DAY), to: ymd(today0 - 5 * DAY) }, /on or before/],
    [{ chain: "solana", from: "20-11-2026" }, /date like/],
    [{ chain: "solana", from: "2026-02-30" }, /calendar date/],
    [{ chain: "solana", from: ymd(today0 - 2 * DAY), to: ymd(today0 + 3 * DAY) }, /after today/],
    [{ chain: "solana", from: ymd(today0) }, /complete UTC day/],
    [{ chain: "solana", days: "0" }, /1 to 30/],
    [{ chain: "solana", days: "31" }, /1 to 30/],
    [{ chain: "solana", days: "7", from: ymd(today0 - 3 * DAY) }, /either days or from/],
    [{ chain: "nochain" }, /not a chain/],
    [{ preset: "nope" }, /Unknown preset/],
  ];
  for (const [query, message] of cases) {
    const r = await call(radar, query);
    assert.equal(r.status, 400, JSON.stringify(query));
    assert.match(r.body.error, message, JSON.stringify(query));
  }
});

test("a chain without a launchpad lineup says it is not supported yet", async () => {
  for (const chain of ["bsc", "base", "monad"]) {
    const r = await call(radar, { chain, days: "7" });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /not supported yet/);
    assert.ok(r.body.chains.some((c) => c.id === "solana" && c.supported));
  }
});

test("missing key gives a clear 503 for a live input; the saved preset still opens", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  try {
    const r = await call(radar, { chain: "solana", days: "1" });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /BIRDEYE_API_KEY/);
    assert.equal((await call(radar, { preset: "solana" })).status, 200);
  } finally {
    if (saved) process.env.BIRDEYE_API_KEY = saved;
  }
});

/** Every section of a live build has data. */
function assertLive(r, days) {
  assert.equal(r.status, 200, r.body?.error);
  const s = r.body.snapshot;
  assert.equal(r.body.mode, "live");
  assert.equal(s.meta.days.length, days);
  const pump = s.rows.find((x) => x.id === "pump.fun");
  assert.ok(pump.daily.launches.every((n) => n > 1000), "pump.fun launches every day");
  assert.ok(s.rows.some((x) => x.daily.grads.some((n) => n > 0)), "graduations");
  assert.ok(pump.windows["24h"].volume > 0 && pump.daily.volume.some((v) => v > 0), "volume and daily volume");
  assert.ok(pump.cohort.launched > 0 && pump.cohort.alive > 0, "league row");
  assert.ok(pump.top.length > 0 && pump.recentGrads.length > 0, "top tokens and latest graduations");
  assert.ok(s.chain.days.length > 30, "chain backdrop");
  assert.equal(s.meta.providers.otc, "off");
  assert.ok(!/gmgn/i.test(JSON.stringify(s)));
  return s;
}

test("live: the last complete day, plus today so far", live, async () => {
  const r = await untilReady(radar, { chain: "solana", days: "1" }, { maxCalls: 80 });
  const s = assertLive(r, 1);
  assert.equal(s.meta.range.includesToday, true);
  assert.ok(s.rows.find((x) => x.id === "pump.fun").today.launches > 0, "today so far");
});

test("live: a past range that ends before yesterday has no today (RADAR_TEST_FULL=1)", { skip: !(hasKey && process.env.RADAR_TEST_FULL) && "set RADAR_TEST_FULL=1 and BIRDEYE_API_KEY" }, async () => {
  const r = await untilReady(radar, { chain: "solana", from: ymd(today0 - 4 * DAY), to: ymd(today0 - 3 * DAY) }, { maxCalls: 80 });
  const s = assertLive(r, 2);
  assert.equal(s.meta.range.includesToday, false);
  assert.ok(s.rows.every((x) => x.today.launches === 0 && x.today.grads === 0));
});

test("optional provider: OTC's coin list answers with coins and a total", live, async () => {
  const page = await otcPage(1).catch(() => null);
  if (!page) return console.warn("  OTC coin list unreachable (optional provider)");
  assert.ok(page.coins.length > 0 && page.total > page.coins.length);
});
