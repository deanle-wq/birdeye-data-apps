// The engine on made-up pump.fun rows and Birdeye market rows. No network calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { slimCoin, classify, summarize } from "../api/_lib/dev.mjs";

const coin = (mint, extra = {}) => ({ mint, symbol: "AAA", name: "A", creator: "W", program: "pump", initialized: true, complete: false, created_timestamp: 1_776_000_000_000, usd_market_cap: 5000, last_trade_timestamp: 1_777_000_000_000, ...extra });

test("launch status from pump.fun: graduated, still on the curve, no launchpad", () => {
  assert.equal(slimCoin(coin("a", { complete: true })).launch, "graduated");
  assert.equal(slimCoin(coin("b")).launch, "curve");
  assert.equal(slimCoin(coin("c", { program: "non_launchpad", initialized: false, created_timestamp: undefined })).launch, "none");
  assert.equal(slimCoin(coin("d", { program: "meteora_dbc" })).launchpad, "Meteora DBC");
  assert.equal(slimCoin(coin("e")).created, 1_776_000_000);
});

test("outcome: liquidity at or above the threshold is still trading; no market row is faded; unchecked stays unchecked", () => {
  const row = slimCoin(coin("a"));
  assert.equal(classify(row, { liquidity: 1000, market_cap: 50_000 }, 1000).outcome, "trading");
  assert.equal(classify(row, { liquidity: 999, market_cap: 50_000 }, 1000).outcome, "faded");
  assert.equal(classify(row, null, 1000).outcome, "faded");
  assert.equal(classify(row, undefined, 1000).outcome, "unchecked");
});

test("summary: totals, graduated share, survivors, reused tickers, the unlisted tail", () => {
  const rows = [
    classify(slimCoin(coin("a", { complete: true, symbol: "ANSEM", usd_market_cap: 9e6 })), { liquidity: 9e5, market_cap: 8e6 }, 1000),
    classify(slimCoin(coin("b", { symbol: "ansem", created_timestamp: 1_777_728_000_000 })), { liquidity: 10 }, 1000),
    classify(slimCoin(coin("c", { symbol: "BULL", usd_market_cap: 3100 })), undefined, 1000),
  ];
  const s = summarize(rows, { total: 10, minLiquidity: 1000, checked: 2 });
  assert.equal(s.listed, 3);
  assert.equal(s.unlisted, 7);
  assert.equal(s.unlisted_below_usd, 3100);
  assert.equal(s.graduated, 1);
  assert.equal(s.graduated_pct, 33.3);
  assert.equal(s.trading, 1);
  assert.equal(s.faded, 1);
  assert.equal(s.biggest.symbol, "ANSEM");
  assert.deepEqual(s.tickers, [{ symbol: "ANSEM", count: 2 }]);
  assert.equal(s.span_days, 20);
  assert.equal(s.per_day, 0.5, "every created token (10) over the listed span");
});
