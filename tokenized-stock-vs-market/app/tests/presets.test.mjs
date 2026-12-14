// Preset files, and one live smoke test per preset (skipped without BIRDEYE_API_KEY).
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import compare from "../api/compare.mjs";
import timeline from "../api/timeline.mjs";
import { call, hasKey } from "./helpers.mjs";

const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };
const dir = new URL("../presets/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("index.json", dir)));
const presets = index.presets.map((id) => JSON.parse(readFileSync(new URL(`${id}.json`, dir))));

test("preset files are complete", () => {
  assert.ok(index.presets.includes(index.default));
  for (const p of presets) {
    assert.ok(p.inputs.token && p.inputs.chain && p.inputs.ticker, p.id);
  }
});

for (const p of presets) {
  test(`preset ${p.id}: token vs reference, closed stretches, timeline`, live, async () => {
    const r = await call(compare, p.inputs);
    assert.equal(r.status, 200, r.body?.error);
    assert.ok(r.body.rows.length > 100, "token candles");
    assert.ok(r.body.reference, `reference: ${r.body.warnings.join(" ")}`);
    assert.ok(r.body.stretches.length >= 1, "a closed stretch");
    assert.ok(r.body.stats.median_abs_gap_open_pct != null);
    assert.ok(r.body.stats.widest_gap_closed_pct != null);
    // the weekend move shows: all the stock's tokens fell together, so the held price is what reveals it
    assert.ok(r.body.stats.widest_gap_closed_pct < -4, `widest closed gap ${r.body.stats.widest_gap_closed_pct}%`);
    assert.ok(r.body.stats.widest_gap_to_others_closed_pct < 2);
    const t = await call(timeline, { chain: p.inputs.chain, token: p.inputs.token });
    assert.equal(t.status, 200, t.body?.error);
    assert.equal(t.body.available, true, t.body.reason);
    assert.ok(t.body.registry_assets > 100 && t.body.series.length > 10);
    assert.equal(t.body.token.in_registry, true);
    assert.ok(t.body.token.deployed_unix, "the preset token's deploy date");
  });
}

test("with the reference off, the token's own price still loads", live, async () => {
  const p = presets[0];
  const r = await call(compare, { ...p.inputs, pool: undefined, peers: "off", refresh: "1" });
  assert.equal(r.status, 200, r.body?.error);
  assert.equal(r.body.reference, null);
  assert.ok(r.body.rows.length > 100);
  assert.ok(r.body.rows.every((row) => row[2] === null));
  assert.match(r.body.warnings[0], /Reference turned off/);
  assert.deepEqual(r.body.stretches, []);
});
