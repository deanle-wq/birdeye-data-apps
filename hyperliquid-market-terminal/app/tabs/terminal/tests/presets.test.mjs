// One smoke test per preset: the market route answers and every section has data.
// Needs BIRDEYE_API_KEY; without it the live checks are skipped.
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import market from "../api/market.mjs";
import traders from "../api/traders.mjs";
import candles from "../api/candles.mjs";
import { call, hasKey } from "./helpers.mjs";

const presetDir = new URL("../presets/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("index.json", presetDir)));
const presets = index.presets.map((id) => JSON.parse(readFileSync(new URL(`${id}.json`, presetDir))));

test("preset files are complete", () => {
  assert.ok(index.presets.includes(index.default));
  for (const preset of presets) {
    assert.match(preset.inputs.market, /^(?:[a-z]{1,8}:)?[A-Za-z0-9]{1,20}$/, preset.id);
    assert.ok(preset.display.name && preset.display.market && preset.display.description, preset.id);
  }
});

for (const preset of presets) {
  test(`preset ${preset.id} (${preset.inputs.market}) loads every section`, { skip: !hasKey && "BIRDEYE_API_KEY not set" }, async () => {
    const m = await call(market, { symbol: preset.inputs.market });
    assert.equal(m.status, 200, m.body?.error);
    assert.ok(Number(m.body.overview.price) > 0, "overview price");
    assert.ok(m.body.positions.length > 0, "open positions");
    // the table is the largest positions by value, not the newest
    const values = m.body.positions.map((p) => Math.abs(Number(p.position_value) || 0));
    assert.deepEqual(values, [...values].sort((a, b) => b - a), "positions sorted by value, largest first");
    assert.ok(m.body.liquidation_map.length > 0, "liquidation map");
    const c = await call(candles, { symbol: preset.inputs.market });
    if (c.status === 200) assert.ok(c.body.candles.length > 0, "candles");
    else console.warn(`  ${preset.id}: Hyperliquid candles unavailable (optional provider)`);
  });
}

test("traders leaderboard answers for every timeframe", { skip: !hasKey && "BIRDEYE_API_KEY not set" }, async () => {
  for (const timeframe of ["1d", "7d", "30d", "all"]) {
    const t = await call(traders, { timeframe });
    assert.equal(t.status, 200, `${timeframe}: ${t.body?.error}`);
    assert.ok(t.body.traders.length > 0, timeframe);
  }
});
