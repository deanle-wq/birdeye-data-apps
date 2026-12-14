// One smoke test per preset: every chain answers with a summary and token rows. Live checks need BIRDEYE_API_KEY.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import pnl from "../api/pnl.mjs";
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
    assert.deepEqual(config.chains, p.inputs.chains);
  });

  test(`preset ${p.id}: every chain returns a summary and token PnL rows`, live, async () => {
    for (const chain of p.inputs.chains) {
      const r = await call(pnl, { wallet: p.inputs.wallet, chain, duration: p.inputs.duration });
      assert.equal(r.status, 200, `${chain}: ${r.body?.error}`);
      assert.ok(r.body.summary, "summary");
      assert.ok(r.body.tokens.length > 0, "token rows");
      for (const row of r.body.tokens) {
        assert.ok(Math.abs(row.realized_pnl_usd + row.unrealized_pnl_usd - row.total_pnl_usd) < 0.01, `${row.symbol}: total = realized + unrealized`);
      }
      const totals = r.body.tokens.map((row) => row.total_pnl_usd);
      assert.deepEqual(totals, [...totals].sort((a, b) => b - a), "sorted by total PnL");
    }
  });
}
