// One smoke test per preset: the routes answer and every section has data.
// Needs BIRDEYE_API_KEY; without it the live checks are skipped.
process.env.PAIR_SCAN_PAGES ||= "60"; // keep test builds small: the census continues on later builds
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { call, callLive, hasKey } from "./helpers.mjs";

// one function serves every view (api/pair.mjs), so one census serves them all
const { default: pair } = await import("../api/pair.mjs");
const snapshot = (req, res) => pair({ ...req, query: { ...req.query, view: "snapshot" } }, res);
const leaderboard = (req, res) => pair({ ...req, query: { ...req.query, view: "leaderboard" } }, res);
const moves = (req, res) => pair({ ...req, query: { ...req.query, view: "moves" } }, res);

const presetDir = new URL("../presets/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("index.json", presetDir)));
const presets = index.presets.map((id) => JSON.parse(readFileSync(new URL(`${id}.json`, presetDir))));

test("preset files are complete", () => {
  assert.ok(index.presets.includes(index.default));
  for (const preset of presets) {
    assert.match(preset.inputs.quote, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/, preset.id);
    assert.equal(preset.inputs.chain, "solana", preset.id);
    assert.ok(preset.label && preset.copy?.title && preset.copy?.headline, preset.id);
    for (const t of preset.inputs.themes) assert.doesNotThrow(() => new RegExp(t.pattern, "i"), `${preset.id}/${t.id}`);
  }
});

for (const preset of presets) {
  test(`preset ${preset.id} loads every section`, { skip: !hasKey && "BIRDEYE_API_KEY not set" }, async () => {
    // a build that runs past RESPOND_MS answers with what it has read (meta.building); the page polls
    // until the build is done, and so does the test
    let r = await callLive(snapshot, { preset: preset.id });
    for (let i = 0; i < 6 && r.status === 200 && r.body.meta.building; i++) r = await callLive(snapshot, { preset: preset.id });
    assert.equal(r.status, 200, r.body?.error);
    assert.equal(r.body.meta.building, false, "a finished build");
    const s = r.body;
    assert.ok(s.quote?.symbol && Number(s.quote.price) > 0, "quote token overview");
    assert.ok(s.meta.markets_total > 0 && s.meta.census.pages_read > 0, "census started");
    assert.ok(s.totals.tokens > 0, "coins paired with the quote token");
    assert.equal(s.categories.length, preset.inputs.themes.length + 1, "one card per theme plus other");
    assert.ok(s.leaderboard.length > 0, "leaderboard");
    assert.ok(s.leaderboard.slice(0, 20).some((row) => row.mc !== null || row.holders !== null), "market data on the first rows");
    assert.equal(s.timeline.length, 72, "hourly launches");
    assert.ok(s.days.length > 1, "daily launches");
    assert.equal(s.config.copy.title, preset.copy.title);
    const page = await callLive(leaderboard, { preset: preset.id, sort: "liquidity", offset: 0, limit: 50 });
    assert.equal(page.status, 200, page.body?.error);
    assert.ok(page.body.rows.length > 0, "leaderboard page");
    if (preset.inputs.themes.length) assert.ok(s.families.length > 0, "clone families");
    if (preset.inputs.baselines.length) {
      const mv = await callLive(moves, { preset: preset.id });
      assert.equal(mv.status, 200, mv.body?.error);
      assert.ok(mv.body.rows.length > 0, "moves rows");
      assert.ok(mv.body.baselines.every((b) => b.ready), "baselines have passed");
      assert.ok(mv.body.rows.some((row) => Object.values(row.moves).some((m) => m && m.usd !== null)), "at least one coin has a move");
      assert.ok(mv.body.quote.moves && Object.values(mv.body.quote.moves).some((v) => v !== null), "the quote token's own move");
    }
  });
}
