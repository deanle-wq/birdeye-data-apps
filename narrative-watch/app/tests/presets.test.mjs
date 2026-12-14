// One smoke test per preset: the snapshot route answers and every section has data.
// Needs BIRDEYE_API_KEY; without it the live checks are skipped.
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import snapshot from "../api/snapshot.mjs";
import { call, hasKey } from "./helpers.mjs";

const dir = new URL("../presets/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("index.json", dir)));
const presets = index.presets.map((id) => JSON.parse(readFileSync(new URL(`${id}.json`, dir))));

test("preset files are complete", () => {
  for (const p of presets) {
    assert.ok(p.inputs.themes.length && p.inputs.start && p.inputs.chains.length, p.id);
    assert.ok(p.copy.title && p.copy.headline && p.copy.topic && p.copy.event, p.id);
    if (p.registry) assert.ok(readFileSync(new URL(`../${p.registry}`, import.meta.url)).length > 1000, `${p.id} registry`);
  }
});

for (const p of presets) {
  test(`preset ${p.id} loads every section`, { skip: !hasKey && "BIRDEYE_API_KEY not set" }, async () => {
    const r = await call(snapshot, { preset: p.id });
    assert.equal(r.status, 200, r.body?.error);
    const s = r.body;
    assert.equal(s.config.id, p.id);
    assert.ok(s.totals.themed_after > 0, "matching tokens");
    assert.ok(s.totals.launches_after > 0, "launches read");
    assert.equal(s.themes.length, p.inputs.themes.length, "one row per theme");
    assert.ok(s.hourly.length > 0, "hourly series");
    assert.ok(s.rows.length > 0, "token table");
    assert.ok(Array.isArray(s.revived), "older tokens list");
    assert.equal(s.meta.caught_up, true, "a preset's saved registry covers its window");
    assert.deepEqual(s.meta.chain_errors, {});
  });
}
