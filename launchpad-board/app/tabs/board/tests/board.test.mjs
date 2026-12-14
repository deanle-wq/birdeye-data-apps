// One live smoke test per preset (skipped without BIRDEYE_API_KEY); offline tests for the config,
// refusals, the missing key, a failed public list and the engine on a fixed sample.
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import board from "../api/board.mjs";
import { buildBoard, matchesPrefix, sector, slimFromMultiple, slimToken, typeFor } from "../api/_lib/board.mjs";
import * as inputs from "../api/_lib/inputs.mjs";
import { call, hasKey } from "./helpers.mjs";

const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };
const dir = new URL("../presets/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("index.json", dir)));
const presets = index.presets.map((id) => JSON.parse(readFileSync(new URL(`${id}.json`, dir))));

test("preset files are complete and valid configs", () => {
  assert.ok(index.presets.includes(index.default));
  for (const p of presets) {
    assert.ok(p.display?.name && p.display?.unit, `${p.id} needs page copy`);
    assert.doesNotThrow(() => inputs.config(p.inputs), p.id);
  }
});

for (const p of presets) {
  test(`preset ${p.id} (${p.inputs.list}, ${p.inputs.chain}) builds a board`, live, async () => {
    const r = await call(board, { ...p.inputs });
    assert.equal(r.status, 200, r.body?.error);
    assert.ok(r.body.tokens.length > 0, "tokens");
    assert.ok(r.body.tokens.every((t) => t.address), "addresses");
    assert.ok(r.body.tokens.some((t) => t.volume_24h > 0), "some 24h volume");
    assert.equal(r.body.sector.token_count, r.body.tokens.length);
    assert.ok(r.body.discovery.birdeye_calls > 0);
    if (p.inputs.prefixes) assert.ok(r.body.tokens.every((t) => matchesPrefix(t.address, p.inputs.prefixes.split(","))), "prefix filter");
    if (p.inputs.list === "meme_list") assert.ok(r.body.tokens.every((t) => ["Graduated", "Bonding curve"].includes(t.type)), "curve badge from meme_info");
  });
}

test("bad configs are refused before any API call", async () => {
  const cases = [
    {},
    { list: "scrape", chain: "solana" },
    { list: "token_list", chain: "dogechain" },
    { list: "token_list", chain: "base", prefixes: "0xZZ" },
    { list: "token_list", chain: "base", pages: "50" },
    { list: "meme_list", chain: "solana" },
    { list: "meme_list", chain: "solana", platform_ids: "0x1111111111111111111111111111111111111111" },
    { list: "public_list", chain: "solana", provider: "pump" },
    { list: "public_list", chain: "base", provider: "otc" },
    { list: "addresses", chain: "base", addresses: "0x123" },
    { list: "token_list", chain: "base", type_rules: "<script>:x" },
    { list: "token_list", chain: "base", max_tokens: "5000" },
  ];
  for (const query of cases) {
    const r = await call(board, query);
    assert.equal(r.status, 400, JSON.stringify(query));
    assert.ok(r.body.error.length > 10);
  }
});

test("missing key gives a clear 503", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  try {
    const r = await call(board, {}, { method: "POST", body: { list: "addresses", chain: "base", addresses: "0x1111111111111111111111111111111111111111" } });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /BIRDEYE_API_KEY/);
  } finally {
    if (saved) process.env.BIRDEYE_API_KEY = saved;
  }
});

test("a public list that does not answer gives a readable 502", async () => {
  const c = inputs.config({ list: "public_list", chain: "solana", provider: "otc" });
  await assert.rejects(buildBoard(c, async () => ({}), { otc: { coins: async () => null } }), (e) => e.status === 502 && /public coin list/.test(e.message));
});

test("engine on a fixed sample: prefixes, type rules, pricing and totals", async () => {
  const b20 = inputs.config(presets.find((p) => p.id === "b20").inputs);
  const rows = [
    { address: "0xB2000000000000000000007BF6D5cBb0E24cB301", symbol: "A", volume_24h_usd: 500, liquidity: 100, market_cap: 1000, unique_wallet_24h: 3 },
    { address: "0xB201000000000000000000000000000000000001", symbol: "S", volume_24h_usd: 900, liquidity: 50, market_cap: 2000, unique_wallet_24h: 2 },
    { address: "0x4200000000000000000000000000000000000006", symbol: "WETH", volume_24h_usd: 9e9 },
  ];
  const fake = async (path) => (path === "/defi/v3/token/list" ? { items: rows } : {});
  const out = await buildBoard({ ...b20, pages: 1 }, fake);
  assert.deepEqual(out.tokens.map((t) => [t.symbol, t.type]), [["S", "Stablecoin"], ["A", "Asset"]]);
  assert.equal(out.sector.total_volume_24h, 1400);
  assert.equal(out.sector.total_unique_wallets_24h, 5);
  assert.deepEqual(out.sector.types, { Stablecoin: { count: 1, volume_24h: 900 }, Asset: { count: 1, volume_24h: 500 } });

  assert.equal(slimToken({ address: "x", meme_info: { graduated: true, creation_time: 10 } }).own_type, "Graduated");
  assert.equal(typeFor("0xb201ab", [{ prefix: "0xB201", label: "Stablecoin" }], null, "Asset"), "Stablecoin");
  const priced = slimFromMultiple({ address: "m", symbol: "M", launched_at: 5, type: "etf" }, { price: 2, market_cap: 10, liquidity: 4 }, { volume_24h_usd: 7, trade_24h: 3 });
  assert.deepEqual([priced.price, priced.market_cap, priced.volume_24h, priced.trades_24h, priced.launched_at, priced.own_type, priced.covered], [2, 10, 7, 3, 5, "etf", true]);
  assert.equal(slimFromMultiple({ address: "n" }, null, null).covered, false);
  assert.equal(sector([]).token_count, 0);
});

test("the Argus membership check only runs on Arc and only for known checks", async () => {
  for (const [query, message] of [
    [{ list: "token_list", chain: "base", verify: "argus" }, /use chain=arc/],
    [{ list: "token_list", chain: "arc", verify: "nope" }, /not a known membership check/],
  ]) {
    const r = await call(board, query);
    assert.equal(r.status, 400, JSON.stringify(query));
    assert.match(r.body.error, message);
  }
});

test("a membership check that does not answer gives a readable 502", async () => {
  const c = { list: "token_list", chain: "arc", prefixes: [], pages: 1, vol_floor: 0, max_tokens: 10, verify: "argus", type_rules: [], default_type: "Token" };
  const fake = async () => ({ items: [{ address: "0x1111111111111111111111111111111111111111", symbol: "A", volume_24h_usd: 1 }] });
  await assert.rejects(buildBoard(c, fake, { argus: { verify: async () => null } }), (e) => e.status === 502 && /membership check/.test(e.message));
});
