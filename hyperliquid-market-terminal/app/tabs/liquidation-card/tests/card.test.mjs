// Preset smoke test plus inputs that were never presets. Live checks need BIRDEYE_API_KEY.
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import market from "../api/market.mjs";
import { call, hasKey } from "./helpers.mjs";

const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };
const dir = new URL("../presets/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("index.json", dir)));
const presets = index.presets.map((id) => JSON.parse(readFileSync(new URL(`${id}.json`, dir))));

for (const p of presets) {
  test(`preset ${p.id} (${p.inputs.market}) returns a map and an overview`, live, async () => {
    const r = await call(market, { symbol: p.inputs.market });
    assert.equal(r.status, 200, r.body?.error);
    assert.ok(r.body.map.length > 0, "liquidation buckets");
    assert.ok(Number(r.body.overview.price) > 0, "mark price");
    assert.match(r.headers["cache-control"], /s-maxage=5/);
  });
}

test("large (BTC) and small (kPEPE) markets load", live, async () => {
  for (const symbol of ["BTC", "kPEPE"]) {
    const r = await call(market, { symbol });
    assert.equal(r.status, 200, `${symbol}: ${r.body?.error}`);
    assert.ok(r.body.map.length > 0, symbol);
  }
});

test("?refresh=1 within 5 s is answered from memory: no new upstream read", live, async () => {
  const first = await call(market, { symbol: "BTC" });
  const again = await call(market, { symbol: "BTC", refresh: "1" });
  assert.equal(again.status, 200, again.body?.error);
  assert.equal(again.body.captured_at, first.body.captured_at, "same read");
  assert.equal(again.headers["cache-control"], "no-store", "refresh skips the edge cache only");
});

test("unknown market answers 404 with a message", live, async () => {
  const r = await call(market, { symbol: "NOPE123" });
  assert.equal(r.status, 404);
  assert.match(r.body.error, /No Hyperliquid perps market/);
});

test("invalid symbols are refused before any API call", async () => {
  for (const symbol of ["", "bad sym", "<b>", "x".repeat(30)]) {
    const r = await call(market, { symbol });
    assert.equal(r.status, 400, symbol);
  }
});

test("missing key gives a clear 503", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  try {
    const r = await call(market, { symbol: "BTC" });
    assert.equal(r.status, 503);
  } finally {
    if (saved) process.env.BIRDEYE_API_KEY = saved;
  }
});
