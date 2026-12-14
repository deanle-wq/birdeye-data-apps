// One smoke test per preset. Live checks need BIRDEYE_API_KEY; without it they are skipped.
// laptop costs 5 top_traders pages + 1 PnL batch; pepe 3 pages + 1 batch.
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as inputs from "../api/_lib/inputs.mjs";
import traders from "../api/traders.mjs";
import { call, hasKey } from "./helpers.mjs";

const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };
const dir = new URL("../presets/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("index.json", dir)));
const presets = index.presets.map((id) => JSON.parse(readFileSync(new URL(`${id}.json`, dir))));

test("preset files are complete and valid", () => {
  assert.ok(index.presets.includes(index.default));
  for (const p of presets) {
    const chain = inputs.chain(p.inputs.chain);
    assert.equal(inputs.address(p.inputs.address, chain), p.inputs.address, p.id);
    inputs.board(p.inputs);
    assert.ok(p.label, `${p.id} label`);
  }
});

for (const p of presets) {
  test(`preset ${p.id} (${p.inputs.chain}) loads traders with PnL`, live, async () => {
    const r = await call(traders, { query: { ...p.inputs, limit: String(p.inputs.limit) } });
    assert.equal(r.status, 200, r.body?.error);
    assert.ok(r.body.traders.length > 0, "traders");
    assert.ok(r.body.traders.some((t) => t.pnl && Number.isFinite(t.pnl.total)), r.body.pnl_note || "PnL joined");
  });
}
