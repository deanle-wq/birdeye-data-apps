// One smoke test per preset: the wallet list reads, shared buys are scored, and one follow-through answers. Live checks need BIRDEYE_API_KEY.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import together from "../api/together.mjs";
import follow from "../api/follow.mjs";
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
    const { wallets, problems } = Inputs.parseWallets(Inputs.toText(p.inputs.wallets));
    assert.deepEqual(problems, []);
    assert.equal(wallets.length, p.inputs.wallets.length, "no wallet lost or merged");
    assert.ok(wallets.length >= 2);
    assert.deepEqual(Inputs.settings(p.inputs).problems, []);
  });

  test(`preset ${p.id}: wallets read, shared buys scored, one follow-through`, live, async () => {
    const s = Inputs.settings(p.inputs).values;
    const wallets = Inputs.toParam(Inputs.parseWallets(Inputs.toText(p.inputs.wallets)).wallets);
    // what the page does for a preset: GET ?preset=<id> (fixed list, so a link may run it)
    const r = await call(together, { preset: p.id });
    assert.equal(r.status, 200, r.body?.error);
    assert.equal(r.body.wallets.length, Inputs.parseWallets(wallets).wallets.length);
    const c = r.body.coverage;
    console.log(`  ${c.wallets_ok}/${c.wallets_queried} wallets read (${c.wallets_active} traded, ${c.wallets_truncated} capped, ${c.calls} calls); ${r.body.totals.together_tokens} of ${r.body.totals.tokens_touched} tokens bought together; median drift ${r.body.totals.median_drift_pct}%`);
    for (const row of r.body.consensus.slice(0, 5)) console.log(`  ${row.symbol}: ${row.wallet_count} wallets, first ${row.sequence[0].label}, drift ${row.price_drift_pct}%, ${row.state}`);
    assert.ok(c.wallets_ok >= 1);
    for (const row of r.body.consensus) {
      assert.ok(row.wallet_count >= s.min_wallets);
      assert.equal(row.sequence.length, row.wallet_count);
      assert.ok(row.sequence.every((w, i) => i === 0 || w.ts >= row.sequence[i - 1].ts), "entry order");
    }
    const top = r.body.consensus[0];
    if (!top) return;
    const entry = top.sequence[1] || top.sequence[0];
    const f = await call(follow, { wallet: entry.address, token: top.address, t0: String(entry.ts), evm_chain: s.evm_chain });
    assert.equal(f.status, 200, f.body?.error);
    console.log(`  follow-through ${top.symbol} after ${entry.label}: ${f.body.tail.buyers} buyers, ${Math.round(f.body.tail.buy_usd)} USD bought, wallet sold ${f.body.leader.sold_pct === null ? "n/a" : Math.round(f.body.leader.sold_pct * 100) + "%"} → ${f.body.verdict}, ${f.body.tail.pages} pages${f.body.tail.truncated ? " (capped)" : ""}`);
    assert.ok(f.body.buckets.length >= 1);
  });
}
