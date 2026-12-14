// One live smoke test per preset (skipped without BIRDEYE_API_KEY); offline tests for inputs,
// refusals, the missing key, a failed OTC list, and the source's gates and tiers on a fixed sample.
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import screen from "../api/screen.mjs";
import * as inputs from "../api/_lib/inputs.mjs";
import { qualityModel, rank, runScreen, tierFor } from "../api/_lib/screen.mjs";
import { call, hasKey } from "./helpers.mjs";

const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };
const dir = new URL("../presets/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("index.json", dir)));
const presets = index.presets.map((id) => JSON.parse(readFileSync(new URL(`${id}.json`, dir))));

test("preset files are complete and valid inputs", () => {
  assert.ok(index.presets.includes(index.default));
  for (const p of presets) {
    assert.doesNotThrow(() => inputs.screen(p.inputs), p.id);
  }
});

for (const p of presets) {
  test(`preset ${p.id} (${p.inputs.universe}, ${p.inputs.chain}) screens`, live, async () => {
    const r = await call(screen, { ...p.inputs });
    assert.equal(r.status, 200, r.body?.error);
    assert.ok(r.body.totals.tracked > 0, "tokens with market data");
    assert.deepEqual(Object.keys(r.body.tiers), ["fresh", "large", "mid", "emerging"]);
    for (const tier of Object.values(r.body.tiers)) {
      assert.ok(tier.tokens.length <= p.inputs.top);
      assert.ok(tier.tokens.every((t) => t.quality.status === "Qualified"), "only qualified tokens are ranked");
    }
    assert.equal(r.body.totals.qualified + r.body.totals.watch, r.body.totals.tracked);
  });
}

test("bad inputs are refused before any API call", async () => {
  const cases = [
    { chain: "dogechain" },
    { universe: "pump" },
    { universe: "otc", chain: "base" },
    { floor: "200000", mid: "100000" },
    { min_holders: "-5" },
    { top: "500" },
    { pages: "abc" },
    { sort: "<script>" },
  ];
  for (const query of cases) {
    const r = await call(screen, query);
    assert.equal(r.status, 400, JSON.stringify(query));
    assert.ok(r.body.error.length > 10);
  }
});

test("missing key gives a clear 503", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  try {
    const r = await call(screen, {}, { method: "POST", body: { universe: "birdeye", chain: "base" } });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /BIRDEYE_API_KEY/);
  } finally {
    if (saved) process.env.BIRDEYE_API_KEY = saved;
  }
});

test("an OTC list that does not answer gives a readable 502", async () => {
  const s = inputs.screen({ universe: "otc" });
  await assert.rejects(runScreen(s, async () => ({}), { otc: { coins: async () => null } }), (e) => e.status === 502 && /OTC/.test(e.message));
});

test("gates and tiers follow the source rules, with the thresholds as inputs", () => {
  const now = 2_000_000_000;
  const s = inputs.screen({});
  const base = { symbol: "AAA", name: "Token", price: 1, market_cap: 500_000, holder: 60, unique_wallets_24h: 30, volume_24h: 1e5, last_trade_unix_time: now - 600, launched_at: now - 10 * 86400 };
  const q = qualityModel(base, now, s);
  assert.equal(q.status, "Qualified");
  assert.equal(q.fresh, false);
  assert.equal(qualityModel({ ...base, holder: 49 }, now, s).checks.holder_floor, false);
  assert.equal(qualityModel({ ...base, holder: 49 }, now, { ...s, min_holders: 40 }).status, "Qualified", "the holder floor is an input");
  // fresh coins use the fresh gates: 25 holders, 15 traders, a trade within 1 h
  const fresh = { ...base, holder: 30, unique_wallets_24h: 16, launched_at: now - 3600 };
  assert.equal(qualityModel(fresh, now, s).status, "Qualified");
  assert.equal(qualityModel({ ...fresh, last_trade_unix_time: now - 7200 }, now, s).checks.recent_trade, false);
  // OTC rows need a reward route; Birdeye rows have none to check
  assert.equal(qualityModel({ ...base, route: null }, now, s).checks.identity_complete, false);
  assert.equal(qualityModel({ ...base, route: "mint" }, now, s).checks.identity_complete, true);
  assert.deepEqual([4_999, 5_000, 100_000, 1_000_000].map((m) => tierFor(m, s)), [null, "emerging", "mid", "large"]);
  assert.equal(tierFor(150_000, { ...s, mid: 200_000 }), "emerging", "tier bounds are inputs");
  const coins = [500_000, 600_000, 50_000].map((mc, i) => {
    const c = { ...base, symbol: `T${i}`, market_cap: mc, holder: 60 + i * 100 };
    return { ...c, quality: qualityModel(c, now, s), tier: tierFor(mc, s) };
  });
  const ranked = rank(coins, { ...s, top: 1 });
  assert.deepEqual([ranked.mid.observed, ranked.mid.qualified, ranked.mid.tokens.map((t) => t.symbol)], [2, 2, ["T1"]]);
  assert.equal(ranked.emerging.tokens[0].symbol, "T2");
  assert.equal(ranked.large.label, "$1M+");
});
