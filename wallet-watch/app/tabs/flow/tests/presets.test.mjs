// One smoke test per preset (live, needs BIRDEYE_API_KEY), and offline checks that every preset is valid input.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import flow from "../api/flow.mjs";
import { call, hasKey } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const Inputs = require("../inputs.js");
const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };
const dir = new URL("../presets/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("index.json", dir)));
const presets = index.presets.map((id) => JSON.parse(readFileSync(new URL(`${id}.json`, dir))));

test("preset index points at existing presets", () => {
  assert.ok(index.presets.includes(index.default));
  assert.equal(presets.length, index.presets.length);
});

for (const p of presets) {
  test(`preset ${p.id} is valid input`, () => {
    const { config, error } = Inputs.build(p.inputs);
    assert.equal(error, undefined);
    assert.equal(config.wallet, p.inputs.wallet);
  });

  test(`preset ${p.id}: live transfers, counted by hour and token`, live, async () => {
    // what the page does for a preset: GET ?preset=<id> (fixed inputs, so a link may run it)
    const r = await call(flow, { preset: p.id });
    assert.equal(r.status, 200, r.body?.error);
    assert.ok(r.body.tokens.length > 0, "token rows");
    assert.ok(r.body.series.length > 0, "series");
    const sum = r.body.series.reduce((n, b) => n + b.out + b.in, 0);
    assert.equal(sum, r.body.totals.out.transfers + r.body.totals.in.transfers, "series adds up to the totals");
    if (p.inputs.destination) {
      assert.ok(r.body.clock, "clock");
      assert.ok(r.body.clock.totals.batches > 0, "at least one batch to the destination");
    }
  });
}
