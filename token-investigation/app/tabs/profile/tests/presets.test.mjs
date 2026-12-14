// One smoke test per preset. Live checks need BIRDEYE_API_KEY; without it they are skipped.
// Each preset run costs one overview, one security, one markets and one OHLCV call.
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as inputs from "../api/_lib/inputs.mjs";
import profile from "../api/profile.mjs";
import chart from "../api/chart.mjs";
import { call, hasKey } from "./helpers.mjs";

const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };
const dir = new URL("../presets/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("index.json", dir)));
const presets = index.presets.map((id) => JSON.parse(readFileSync(new URL(`${id}.json`, dir))));

test("preset files are complete and valid", () => {
  assert.ok(index.presets.includes(index.default));
  assert.ok(presets.length <= 8);
  for (const p of presets) {
    const chain = inputs.chain(p.inputs.chain);
    assert.equal(inputs.address(p.inputs.address, chain), p.inputs.address, p.id);
    assert.ok(inputs.RANGES[p.inputs.range], `${p.id} range`);
    assert.ok(p.label, `${p.id} label`);
  }
});

for (const p of presets) {
  test(`preset ${p.id} (${p.inputs.chain}) loads overview and chart`, live, async () => {
    const query = { address: p.inputs.address, chain: p.inputs.chain };
    const r = await call(profile, { query });
    assert.equal(r.status, 200, r.body?.error);
    assert.ok(r.body.overview.symbol || r.body.overview.price !== null, "overview");
    assert.ok(r.body.security || r.body.security_note, "security section or its note");
    const c = await call(chart, { query: { ...query, range: p.inputs.range } });
    assert.equal(c.status, 200, c.body?.error);
    assert.ok(Array.isArray(c.body.points));
  });
}
