// One smoke test per preset: every wallet answers with a buy list. Live checks need BIRDEYE_API_KEY.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import buys from "../api/buys.mjs";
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
    assert.deepEqual(Inputs.settings(p.inputs).problems, []);
    assert.ok(p.inputs.title, "title");
  });

  test(`preset ${p.id}: every wallet loads`, live, async () => {
    const s = Inputs.settings(p.inputs).values;
    let shown = 0;
    for (const { address, label } of p.inputs.wallets) {
      const r = await call(buys, { wallet: address, hours: s.hours, min_usd: s.min_usd, per_wallet: s.per_wallet, evm_chain: s.evm_chain });
      assert.equal(r.status, 200, `${label}: ${r.body?.error}`);
      assert.ok(Array.isArray(r.body.buys), label);
      assert.ok(r.body.buys.length <= s.per_wallet, label);
      for (const b of r.body.buys) assert.ok(b.last_buy_at >= r.body.window.from, `${label} ${b.symbol} in window`);
      shown += r.body.buys.length;
      console.log(`  ${label} (${r.body.chain}): ${r.body.swaps_read} swaps, ${r.body.tokens_bought} tokens bought${r.body.truncated ? ", capped" : ""}; shown: ${r.body.buys.map((b) => b.symbol).join(", ") || "none"}`);
    }
    if (p.id === index.default) assert.ok(shown > 0, "the default preset shows buys");
  });
}
