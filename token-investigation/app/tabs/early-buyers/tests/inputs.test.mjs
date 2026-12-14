// Offline: input checks on the server and in the browser twin, and the endpoint allowlist.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import * as inputs from "../api/_lib/inputs.mjs";
import { isAllowedPath } from "../api/_lib/birdeye.mjs";

const require = createRequire(import.meta.url);
const Browser = require("../inputs.js");
const TCC = "0x5dca35e149721d7fa598fdb6f239f5e3e4227777";
const MINT = "4U4U8oXwDyVXGeTffMXds4NAgBgLFwq3wNvTCRTSpump";

test("chain: default solana, four chains, others refused", () => {
  assert.equal(inputs.chain(""), "solana");
  for (const c of ["solana", "bsc", "base", "ethereum"]) assert.equal(inputs.chain(c.toUpperCase()), c);
  assert.throws(() => inputs.chain("dogechain"), /not a chain this tab covers/);
});

test("address is checked per chain; EVM addresses are lower-cased", () => {
  assert.equal(inputs.address(TCC.toUpperCase().replace("0X", "0x"), "bsc"), TCC);
  assert.equal(inputs.address(MINT, "solana"), MINT);
  assert.throws(() => inputs.address(MINT, "bsc"), /not a bsc token address/);
  assert.throws(() => inputs.address(TCC, "solana"), /not a solana token address/);
  for (const bad of ["", "0x123", "<script>", "1".repeat(60)]) assert.throws(() => inputs.address(bad, "base"), (e) => e.status === 400);
});

test("mode and N: minutes 1-60 (default 5), wallets 1-100 (default 20)", () => {
  assert.equal(inputs.mode(undefined), "minutes");
  assert.equal(inputs.mode("Wallets"), "wallets");
  assert.throws(() => inputs.mode("blocks"), /Mode must be/);
  assert.equal(inputs.n("", "minutes"), 5);
  assert.equal(inputs.n(undefined, "wallets"), 20);
  assert.equal(inputs.n("60", "minutes"), 60);
  assert.throws(() => inputs.n("61", "minutes"), /from 1 to 60/);
  assert.throws(() => inputs.n("0", "wallets"), /from 1 to 100/);
  assert.throws(() => inputs.n("2.5", "wallets"), /whole number/);
  assert.equal(inputs.n("100", "wallets"), 100);
});

test("from: unix seconds or ISO, in the past", () => {
  assert.equal(inputs.from(""), null);
  assert.equal(inputs.from("1796051002"), 1796051002);
  assert.equal(inputs.from("2026-11-30T15:03:22Z"), 1796051002);
  assert.throws(() => inputs.from("tomorrow"), /not a start time/);
  assert.throws(() => inputs.from(String(Math.floor(Date.now() / 1000) + 3600)), /not a start time/);
});

test("browser twin agrees with the server", () => {
  assert.deepEqual(Browser.validate({ address: TCC, chain: "bsc", mode: "minutes", n: "4" }), { address: TCC, chain: "bsc", mode: "minutes", n: 4, from: null });
  assert.throws(() => Browser.validate({ address: TCC, chain: "solana" }), /not a solana token address/);
  assert.throws(() => Browser.validate({ address: MINT, chain: "solana", mode: "wallets", n: "101" }), /from 1 to 100/);
  assert.throws(() => Browser.validate({ address: MINT, chain: "tron" }), /Early buyers covers .* the chain chosen is tron/);
});

test("only the four endpoints are allowed", () => {
  for (const p of ["/defi/token_overview", "/defi/token_creation_info", "/defi/v3/token/txs", "/wallet/v2/balance-change"]) assert.ok(isAllowedPath("GET", p), p);
  assert.ok(!isAllowedPath("GET", "/token/v1/first-buyers"));
  assert.ok(!isAllowedPath("GET", "/defi/v3/token/txs/../../holder"));
});

test("an address of another chain family: the message points to the Chain menu", () => {
  assert.throws(() => Browser.validateAddress(TCC, "solana"), /Chain menu/);
  assert.throws(() => Browser.validateAddress(MINT, "bsc"), /Chain menu/);
});
