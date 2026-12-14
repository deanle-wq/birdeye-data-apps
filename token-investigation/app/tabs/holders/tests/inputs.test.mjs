// Offline: input checks on the server and in the browser twin, and the endpoint allowlist.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import * as inputs from "../api/_lib/inputs.mjs";
import { isAllowedPath } from "../api/_lib/birdeye.mjs";

const require = createRequire(import.meta.url);
const Browser = require("../inputs.js");
const MINT = "4U4U8oXwDyVXGeTffMXds4NAgBgLFwq3wNvTCRTSpump";

test("server: chain defaults to solana and refuses other chains", () => {
  assert.equal(inputs.chain(undefined), "solana");
  assert.equal(inputs.chain(" SOLANA "), "solana");
  assert.throws(() => inputs.chain("bsc"), /Solana tokens only; the chain chosen is bsc/);
});

test("server: address must be a Solana mint", () => {
  assert.equal(inputs.address(` ${MINT} `), MINT);
  for (const bad of ["", "not-a-token", "0x5dca35e149721d7fa598fdb6f239f5e3e4227777", "<script>", "1".repeat(60)]) {
    assert.throws(() => inputs.address(bad), (e) => e.status === 400, JSON.stringify(bad));
  }
});

test("server: refresh only on 1 or true", () => {
  assert.equal(inputs.refresh("1"), true);
  assert.equal(inputs.refresh("true"), true);
  assert.equal(inputs.refresh("yes"), false);
  assert.equal(inputs.refresh(undefined), false);
});

test("browser twin agrees with the server", () => {
  assert.equal(Browser.validateAddress(MINT), MINT);
  assert.throws(() => Browser.validateAddress("0x123"), /not a solana token address/);
  assert.throws(() => Browser.validateChain("base"), /Solana tokens only; the chain chosen is base/);
  assert.equal(Browser.validateTop("100"), 100);
  assert.equal(Browser.validateTop(""), 500);
  assert.throws(() => Browser.validateTop("250"), /Top must be one of 100, 500/);
});

test("only the three map endpoints are allowed", () => {
  assert.ok(isAllowedPath("GET", "/defi/v3/token/holder"));
  assert.ok(isAllowedPath("GET", "/defi/token_overview"));
  assert.ok(!isAllowedPath("GET", "/wallet/v2/pnl"));
  assert.ok(!isAllowedPath("GET", "/defi/v3/token/holder/../../wallet/v2/pnl"));
  assert.ok(!isAllowedPath("POST", "/defi/v3/token/holder"));
});

test("browser: trend window defaults to 30D and refuses other values", () => {
  assert.equal(Browser.validateTrend(""), "30D");
  assert.equal(Browser.validateTrend("90d"), "90D");
  assert.throws(() => Browser.validateTrend("1Y"), /4D, 30D, 90D/);
  assert.deepEqual(Browser.TRENDS, inputs.TRENDS);
});

test("allowlist covers the holders vs price endpoints", () => {
  assert.equal(isAllowedPath("GET", "/token/v1/holder/chart"), true);
  assert.equal(isAllowedPath("GET", "/defi/history_price"), true);
});
