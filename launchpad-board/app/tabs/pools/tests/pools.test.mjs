// One smoke test per preset, inputs that were never presets, and bad input. Live checks need BIRDEYE_API_KEY.
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import pools from "../api/pools.mjs";
import { aggregate, slimMarket } from "../api/_lib/pools.mjs";
import { call, hasKey } from "./helpers.mjs";

const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };
const dir = new URL("../presets/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("index.json", dir)));
const presets = index.presets.map((id) => JSON.parse(readFileSync(new URL(`${id}.json`, dir))));

test("preset files are complete", () => {
  assert.ok(index.presets.includes(index.default));
  for (const p of presets) {
    assert.ok(p.inputs.token && p.inputs.chain, p.id);
  }
});

for (const p of presets) {
  test(`preset ${p.id} (${p.inputs.chain}) returns pools, groups and candles`, live, async () => {
    const r = await call(pools, { token: p.inputs.token, chain: p.inputs.chain });
    assert.equal(r.status, 200, r.body?.error);
    assert.ok(r.body.token.symbol, "token symbol from the pools");
    assert.ok(r.body.pools.top.length > 0, "pools");
    assert.ok(r.body.pools.by_counter.length > 0, "pair assets");
    assert.ok(r.body.pools.top.every((pool) => pool.counter !== r.body.token.symbol || pool.token_side === null), "pair asset is never the token itself");
    assert.ok(r.body.ohlcv.length > 1, "candles");
    assert.match(r.headers["cache-control"], /s-maxage=30/);
  });
}

test("a Solana token (token on the base side of its pools) loads", live, async () => {
  const r = await call(pools, { token: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", chain: "solana" });
  assert.equal(r.status, 200, r.body?.error);
  assert.ok(r.body.pools.top.length > 0);
  assert.ok(r.body.pools.by_counter.some((c) => /SOL|USDC/.test(c.asset)), "paired with SOL or USDC");
});

test("an address with no pools answers 404 with a message", live, async () => {
  const r = await call(pools, { token: "0x000000000000000000000000000000000000dEaD", chain: "base" });
  assert.equal(r.status, 404);
  assert.match(r.body.error, /No pools found|no pools/);
});

test("bad input is refused before any API call", async () => {
  const cases = [
    {},
    { token: "0x123", chain: "base" },
    { token: "not-an-address", chain: "solana" },
    { token: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", chain: "base" },
    { token: "0x1111111111111111111111111111111111111111", chain: "dogechain" },
    { token: "<script>", chain: "base" },
  ];
  for (const query of cases) {
    const r = await call(pools, query);
    assert.equal(r.status, 400, JSON.stringify(query));
    assert.ok(r.body.error.length > 10);
  }
});

test("pools come from Birdeye only: no venue lookup", live, async () => {
  const p = presets[0];
  const r = await call(pools, { token: p.inputs.token, chain: p.inputs.chain, refresh: "1" });
  assert.equal(r.status, 200, r.body?.error);
  assert.equal(r.body.venues, null);
  assert.ok(r.body.pools.top.every((pool) => pool.venue === null));
});

test("missing key gives a clear 503", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  try {
    const r = await call(pools, { token: "0x1111111111111111111111111111111111111111", chain: "base" });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /BIRDEYE_API_KEY/);
  } finally {
    if (saved) process.env.BIRDEYE_API_KEY = saved;
  }
});

test("aggregation matches the source rule on a fixed sample", () => {
  const token = "0x1111111111111111111111111111111111111111";
  const rows = [
    { address: "0xa", name: "ETH-TKN", base: { symbol: "ETH", address: "0x0000000000000000000000000000000000000000" }, quote: { symbol: "TKN", address: token }, baseLiquidity: 60, quoteLiquidity: 40, liquidity: 100, volume24h: 500, price: 2e7 },
    { address: "0xb", name: "USDC-TKN", base: { symbol: "USDC", address: "0xusdc" }, quote: { symbol: "TKN", address: token }, liquidity: 50, volume24h: 0, price: 1e4 },
    { address: "0xc", name: "TKN-WETH", base: { symbol: "TKN", address: token }, quote: { symbol: "WETH", address: "0xweth" }, liquidity: 50, volume24h: 100, price: 5e-8 },
  ].map((m) => slimMarket(m, token));
  assert.deepEqual(rows.map((r) => r.counter), ["ETH", "USDC", "WETH"]);
  assert.equal(rows[0].token_price_in_counter, 1 / 2e7);
  assert.equal(rows[2].token_price_in_counter, 5e-8);
  const agg = aggregate(rows, 3);
  assert.equal(agg.total_tvl, 200);
  assert.deepEqual(agg.by_counter.map((c) => [c.asset, c.share]), [["ETH", 50], ["USDC", 25], ["WETH", 25]]);
  assert.equal(agg.top[0].turnover, 5);
  assert.equal(agg.top[1].turnover, 0);
});
