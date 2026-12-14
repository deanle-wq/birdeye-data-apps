// One smoke test per preset: the preset file is complete and its page payload has data in every section.
// A preset opens on its saved snapshot, so this needs no key. Set RADAR_TEST_FULL=1 (with BIRDEYE_API_KEY)
// to also build each preset live: a full 30-day build reads thousands of pages and takes several minutes.
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import radar from "../api/radar.mjs";
import { call, hasKey, untilReady } from "./helpers.mjs";

const appDir = new URL("../", import.meta.url);
const index = JSON.parse(readFileSync(new URL("presets/index.json", appDir)));
const presets = index.presets.map((id) => JSON.parse(readFileSync(new URL(`presets/${id}.json`, appDir))));

/** Every section of the page has something to draw. */
function assertSections(snapshot, label) {
  const { meta, rows, chain, definitions } = snapshot;
  assert.ok(meta.days.length >= 1, `${label}: days`);
  assert.ok(rows.length >= 3, `${label}: launchpad rows`);
  for (const r of rows) {
    assert.equal(r.daily.launches.length, meta.days.length, `${label}: ${r.id} launches per day`);
    assert.equal(r.daily.grads.length, meta.days.length, `${label}: ${r.id} graduations per day`);
    assert.ok(r.cohort && "launched" in r.cohort, `${label}: ${r.id} league row`);
  }
  const launches = rows.reduce((a, r) => a + r.daily.launches.reduce((x, y) => x + y, 0), 0);
  assert.ok(launches > 0, `${label}: daily launches chart`);
  const withVolume = rows.filter((r) => r.windows && r.windows["24h"].volume > 0);
  assert.ok(withVolume.length > 0, `${label}: stats volume`);
  assert.ok(withVolume.some((r) => r.daily.volume && r.daily.volume.some((v) => v > 0)), `${label}: daily volume chart`);
  assert.ok(rows.some((r) => r.top.length > 0), `${label}: top tokens`);
  assert.ok(rows.some((r) => r.recentGrads.length > 0), `${label}: latest graduations`);
  assert.ok(chain.days.length > 30 && chain.trades.every((v) => v > 0), `${label}: chain backdrop`);
  assert.ok(definitions.volumeFloor30d > 0, `${label}: method definitions`);
  assert.ok(!/gmgn/i.test(JSON.stringify(snapshot)), `${label}: no secondary-provider logo hosts`);
}

test("preset files are complete", () => {
  assert.ok(index.presets.includes(index.default));
  for (const p of presets) {
    assert.ok(p.inputs.chain, p.id);
    assert.ok(Number.isInteger(p.inputs.days) && p.inputs.days >= 1 && p.inputs.days <= 30, `${p.id} days`);
    assert.ok(existsSync(new URL(`presets/chains/${p.inputs.chain}.json`, appDir)), `${p.id} chain profile`);
    if (p.snapshot) assert.ok(existsSync(new URL(p.snapshot, appDir)), `${p.id} saved snapshot`);
  }
});

for (const preset of presets) {
  test(`preset ${preset.id} opens on its saved snapshot with every section`, async () => {
    const r = await call(radar, { preset: preset.id });
    assert.equal(r.status, 200, r.body?.error);
    assert.equal(r.body.status, "ready");
    assert.equal(r.body.mode, "saved");
    assert.equal(r.body.profile.chain, preset.inputs.chain);
    assert.ok(r.body.profile.label && r.body.profile.series.length, "chain profile for the page");
    assertSections(r.body.snapshot, preset.id);
  });

  test(`preset ${preset.id} builds live (RADAR_TEST_FULL=1)`, { skip: !(hasKey && process.env.RADAR_TEST_FULL) && "set RADAR_TEST_FULL=1 and BIRDEYE_API_KEY" }, async () => {
    const r = await untilReady(radar, { preset: preset.id, live: "1" }, { maxCalls: 400 });
    assert.equal(r.status, 200, r.body?.error);
    assertSections(r.body.snapshot, `${preset.id} live`);
  });
}

export { assertSections };
