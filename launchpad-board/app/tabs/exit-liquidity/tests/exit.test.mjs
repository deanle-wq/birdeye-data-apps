// One smoke test per preset, inputs that were never presets, and bad input. Live checks need BIRDEYE_API_KEY.
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import exit from "../api/exit.mjs";
import { exitValue, poolEstimate, slimMarket } from "../api/_lib/exit.mjs";
import { call, hasKey } from "./helpers.mjs";

const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };
const dir = new URL("../presets/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("index.json", dir)));
const presets = index.presets.map((id) => JSON.parse(readFileSync(new URL(`${id}.json`, dir))));

test("preset files are complete", () => {
  assert.ok(index.presets.includes(index.default));
  for (const p of presets) {
    assert.ok(Array.isArray(p.inputs.tokens) && p.inputs.tokens.length && p.inputs.chain, p.id);
  }
});

for (const p of presets) {
  test(`preset ${p.id} (${p.inputs.tokens.length} tokens on ${p.inputs.chain}) returns a value per token`, live, async () => {
    const r = await call(exit, { tokens: p.inputs.tokens.join(","), chain: p.inputs.chain, assets: (p.inputs.assets || []).join(",") });
    assert.equal(r.status, 200, r.body?.error);
    assert.equal(r.body.tokens.length, p.inputs.tokens.length);
    assert.ok(r.body.tokens.every((t) => t.symbol), "every token has a symbol");
    // live data moves (a token can lose its pools): every row must carry a source or a status, and the preset must still show values
    assert.ok(r.body.tokens.every((t) => t.exit_source), "every token has a value or a status");
    assert.ok(r.body.tokens.some((t) => ["birdeye", "pool_counter"].includes(t.exit_source)), "the preset shows at least one value");
    assert.ok(r.body.summary.total_exit_liquidity > 0, "total exit liquidity");
    assert.ok(r.body.tokens.every((t) => t.liquidity == null || t.exit_liquidity <= t.liquidity + 1e-6 || t.exit_source === "birdeye"), "pool estimate is capped at liquidity");
    assert.match(r.headers["cache-control"], /s-maxage=60/);
  });
}

test("a large token where Birdeye has its own exit number (WETH on Base, single endpoint)", live, async () => {
  const r = await call(exit, { tokens: "0x4200000000000000000000000000000000000006", chain: "base" });
  assert.equal(r.status, 200, r.body?.error);
  assert.equal(r.body.tokens[0].exit_source, "birdeye");
  assert.ok(r.body.tokens[0].exit_liquidity > 0);
});

test("another chain uses the pool estimate (PEPE on Ethereum, token on the base side)", live, async () => {
  const r = await call(exit, { tokens: "0x6982508145454Ce325dDbE47a25d4ec3d2311933", chain: "ethereum" });
  assert.equal(r.status, 200, r.body?.error);
  assert.equal(r.body.birdeye_exit.available, false);
  assert.equal(r.body.tokens[0].exit_source, "pool_counter");
  assert.ok(r.body.tokens[0].pools.some((p) => p.counted && p.counter === "WETH"));
});

test("Solana: no per-side pool liquidity, so the card says not available instead of $0", live, async () => {
  const r = await call(exit, { tokens: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", chain: "solana" });
  assert.equal(r.status, 200, r.body?.error);
  assert.equal(r.body.tokens[0].exit_source, "unavailable");
  assert.equal(r.body.tokens[0].exit_liquidity, null);
});

test("an address with no pools and no market data answers 404", live, async () => {
  const r = await call(exit, { tokens: "0x000000000000000000000000000000000000dEaD", chain: "ethereum" });
  assert.equal(r.status, 404, JSON.stringify(r.body));
  assert.match(r.body.error, /no pools/i);
});

test("bad input is refused before any API call", async () => {
  const many = Array.from({ length: 21 }, (_, i) => `0x${String(i + 1).padStart(40, "0")}`).join(",");
  const cases = [
    {},
    { tokens: "0x123", chain: "base" },
    { tokens: "not-an-address", chain: "solana" },
    { tokens: "0x4200000000000000000000000000000000000006", chain: "dogechain" },
    { tokens: many, chain: "base" },
    { tokens: "0x4200000000000000000000000000000000000006", chain: "base", assets: "<script>" },
  ];
  for (const query of cases) {
    const r = await call(exit, query);
    assert.equal(r.status, 400, JSON.stringify(query).slice(0, 80));
    assert.ok(r.body.error.length > 10);
  }
});

test("missing key gives a clear 503", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  try {
    const r = await call(exit, { tokens: "0x4200000000000000000000000000000000000006", chain: "base" });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /BIRDEYE_API_KEY/);
  } finally {
    if (saved) process.env.BIRDEYE_API_KEY = saved;
  }
});

test("calculation matches the source rule on a fixed sample", () => {
  const token = "0x1111111111111111111111111111111111111111";
  const assets = ["ETH", "WETH", "USDC"];
  const markets = [
    { name: "ETH-TKN", base: { symbol: "ETH", address: "0x0" }, quote: { symbol: "TKN", address: token }, baseLiquidity: 60, quoteLiquidity: 40, liquidity: 100 },
    { name: "USDC-TKN", base: { symbol: "USDC", address: "0xusdc" }, quote: { symbol: "TKN", address: token }, baseLiquidity: 30, quoteLiquidity: 20, liquidity: 50 },
    { name: "MIAO-TKN", base: { symbol: "MIAO", address: "0xmiao" }, quote: { symbol: "TKN", address: token }, baseLiquidity: 5, quoteLiquidity: 5, liquidity: 10 },
    { name: "TKN-WETH", base: { symbol: "TKN", address: token }, quote: { symbol: "WETH", address: "0xweth" }, baseLiquidity: 10, quoteLiquidity: 15, liquidity: 25 },
  ].map((m) => slimMarket(m, token));
  const est = poolEstimate(markets, assets);
  assert.equal(est.computed, 60 + 30 + 15); // the source counted 60 + 30: it read the base side, so TKN-WETH was missed
  assert.equal(est.sidesReported, true);
  assert.deepEqual(exitValue({ birdeye: null, computed: 105, tokenLiquidity: 80, poolsRead: 4, sidesReported: true }), { value: 80, source: "pool_counter" });
  assert.deepEqual(exitValue({ birdeye: null, computed: 105, tokenLiquidity: 0, poolsRead: 4, sidesReported: true }), { value: 105, source: "pool_counter" });
  assert.deepEqual(exitValue({ birdeye: 42, computed: 105, tokenLiquidity: 80, poolsRead: 4, sidesReported: true }), { value: 42, source: "birdeye" });
  assert.equal(exitValue({ birdeye: null, computed: 0, tokenLiquidity: 80, poolsRead: 4, sidesReported: false }).source, "unavailable");
});
