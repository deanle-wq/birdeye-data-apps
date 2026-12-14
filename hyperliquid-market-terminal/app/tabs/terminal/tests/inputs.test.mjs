// Inputs that were never presets: a large and a small market, an invalid symbol, a market that does not exist.
import { test } from "node:test";
import assert from "node:assert/strict";
import market from "../api/market.mjs";
import wallet from "../api/wallet.mjs";
import traders from "../api/traders.mjs";
import { call, hasKey } from "./helpers.mjs";

const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };

test("large market (BTC) loads", live, async () => {
  const r = await call(market, { symbol: "BTC" });
  assert.equal(r.status, 200, r.body?.error);
  assert.ok(r.body.liquidation_map.length > 0);
});

test("small market (kPEPE) loads", live, async () => {
  const r = await call(market, { symbol: "kPEPE" });
  assert.equal(r.status, 200, r.body?.error);
  assert.ok(Number(r.body.overview.price) > 0);
});

test("invalid symbol is rejected with a message, before any API call", async () => {
  for (const symbol of ["", "bad sym", "<script>", "x".repeat(40)]) {
    const r = await call(market, { symbol });
    assert.equal(r.status, 400, symbol);
    assert.ok(r.body.error.length > 10);
  }
});

test("unknown market answers 404 with a message", live, async () => {
  const r = await call(market, { symbol: "NOPE123" });
  assert.equal(r.status, 404);
  assert.match(r.body.error, /No Hyperliquid perps market/);
});

test("bad wallet and bad timeframe are rejected", async () => {
  assert.equal((await call(wallet, { wallet: "0x123", type: "overview" })).status, 400);
  assert.equal((await call(traders, { timeframe: "2h" })).status, 400);
});

test("missing key gives a clear 503", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  try {
    const r = await call(market, { symbol: "BTC" });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /BIRDEYE_API_KEY/);
  } finally {
    if (saved) process.env.BIRDEYE_API_KEY = saved;
  }
});
