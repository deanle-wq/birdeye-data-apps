// One smoke test per preset: every wallet answers, Solana wallets carry a Birdeye portfolio. Live checks need BIRDEYE_API_KEY.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import portfolio from "../api/portfolio.mjs";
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
    assert.ok(wallets.every((w) => w.kind === "solana"), "Birdeye's wallet holdings cover Solana only");
    assert.ok(p.inputs.title, "title");
  });

  test(`preset ${p.id}: every wallet loads`, live, async () => {
    for (const { address, label } of p.inputs.wallets) {
      const r = await call(portfolio, { wallet: address });
      assert.equal(r.status, 200, `${label}: ${r.body?.error}`);
      if (Inputs.kindOf(address) === "solana") {
        const sol = r.body.portfolios.solana;
        assert.equal(sol.status, "ready", label);
        assert.ok(Array.isArray(sol.items), label);
        assert.ok(typeof sol.total_value_usd === "number", `${label} total`);
      } else {
        assert.ok(Array.isArray(r.body.unavailable), label);
      }
    }
  });
}
