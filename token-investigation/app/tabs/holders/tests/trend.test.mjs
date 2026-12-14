// The /api/holder-trend route (holders vs price, from token-holder-correlation) with Birdeye stubbed,
// plus one live smoke per preset (needs the key).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import handler from "../api/holder-trend.mjs";
import * as inputs from "../api/_lib/inputs.mjs";
import { call, stubFetch, ok, hasKey } from "./helpers.mjs";

const MINT = "4U4U8oXwDyVXGeTffMXds4NAgBgLFwq3wNvTCRTSpump";
const withKey = async (fn) => {
  const saved = process.env.BIRDEYE_API_KEY;
  process.env.BIRDEYE_API_KEY = "test-key";
  try { return await fn(); } finally { if (saved === undefined) delete process.env.BIRDEYE_API_KEY; else process.env.BIRDEYE_API_KEY = saved; }
};

test("window input: default 30D, only 4D / 30D / 90D", () => {
  assert.equal(inputs.trend(undefined), "30D");
  assert.equal(inputs.trend(" 4d "), "4D");
  assert.throws(() => inputs.trend("1Y"), (e) => e.status === 400);
});

test("bad input answers 400 before any API call", async () => {
  let calls = 0;
  const restore = stubFetch(async () => { calls += 1; return ok([]); });
  try {
    assert.equal((await call(handler, { query: { address: "nope" } })).status, 400);
    assert.equal((await call(handler, { query: { address: MINT, trend: "7D" } })).status, 400);
    assert.equal((await call(handler, { query: { address: MINT, chain: "bsc" } })).status, 400);
  } finally { restore(); }
  assert.equal(calls, 0);
});

test("holder points get the latest price at or before their time; summary from first and last", async () => {
  const seen = [];
  const restore = stubFetch(async (url) => {
    const u = new URL(url);
    seen.push(`${u.pathname}?${u.searchParams.get("chart_type") || u.searchParams.get("type")}`);
    if (u.pathname === "/token/v1/holder/chart") {
      return ok([{ timestamp: 300, holder: 120 }, { timestamp: 200, holder: 110 }, { timestamp: 100, holder: 100 }]);
    }
    return ok({ items: [{ unixTime: 100, value: 2 }, { unixTime: 250, value: 3 }] });
  });
  try {
    const r = await withKey(() => call(handler, { query: { address: MINT, trend: "4D" } }));
    assert.equal(r.status, 200, r.body?.error);
    assert.deepEqual(r.body.points, [{ t: 100, holders: 100, price: 2 }, { t: 200, holders: 110, price: 2 }, { t: 300, holders: 120, price: 3 }]);
    assert.equal(r.body.summary.holders_change, 20);
    assert.equal(r.body.summary.holders_change_pct, 20);
    assert.equal(r.body.summary.price_change_pct, 50);
    assert.equal(r.body.interval, "1h");
    assert.deepEqual(seen.sort(), ["/defi/history_price?1H", "/token/v1/holder/chart?1h"]);
  } finally { restore(); }
});

test("no price history keeps the holder line with a warning; no holder history is a 404", async () => {
  let restore = stubFetch(async (url) => (new URL(url).pathname === "/token/v1/holder/chart"
    ? ok([{ timestamp: 100, holder: 5 }])
    : { ok: false, status: 400, json: async () => ({ success: false, message: "bad" }) }));
  try {
    const r = await withKey(() => call(handler, { query: { address: MINT } }));
    assert.equal(r.status, 200, r.body?.error);
    assert.equal(r.body.points[0].price, null);
    assert.match(r.body.warning, /no price history/);
  } finally { restore(); }
  restore = stubFetch(async () => ok([]));
  try {
    const r = await withKey(() => call(handler, { query: { address: MINT } }));
    assert.equal(r.status, 404);
  } finally { restore(); }
});

const presets = JSON.parse(readFileSync(new URL("../presets/index.json", import.meta.url), "utf8")).presets;
for (const id of presets) {
  test(`live: preset ${id} has holder and price history`, { skip: !hasKey && "BIRDEYE_API_KEY not set" }, async () => {
    const preset = JSON.parse(readFileSync(new URL(`../presets/${id}.json`, import.meta.url), "utf8"));
    const r = await call(handler, { query: { address: preset.inputs.address, chain: preset.inputs.chain } });
    assert.equal(r.status, 200, r.body?.error);
    assert.ok(r.body.points.length >= 20, `${r.body.points.length} points`);
    assert.ok(r.body.points.some((p) => p.price != null), "price drawn");
  });
}
