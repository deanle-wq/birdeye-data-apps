// One smoke test per preset (live: pump.fun + Birdeye, needs BIRDEYE_API_KEY), and offline checks that every preset is valid input.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import dev from "../api/dev.mjs";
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

  test(`preset ${p.id}: created tokens listed and the top ones checked on Birdeye`, live, async () => {
    const r = await call(dev, Object.fromEntries(Inputs.apiQuery(Inputs.build(p.inputs).config)));
    assert.equal(r.status, 200, r.body?.error);
    assert.ok(r.body.summary.total >= r.body.tokens.length && r.body.tokens.length > 0, "created tokens");
    assert.equal(r.body.summary.checked, Math.min(p.inputs.check, r.body.tokens.length), "every checked token answered");
    assert.ok(r.body.summary.trading > 0, "at least one still trades");
    assert.ok(r.body.tokens.every((t) => t.outcome !== "trading" || t.liquidity >= p.inputs.min_liquidity));
  });
}
