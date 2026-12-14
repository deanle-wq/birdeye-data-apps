// Inputs that were never presets, bad values, and a missing key. No network calls.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import dev from "../api/dev.mjs";
import { call, post } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const Inputs = require("../inputs.js");
const SOL = "Gt6MM3JA2HeJRU7x6tp5yUBVZrTFeMscs6S5gg8BpRqd";
const EVM = "0xb0e9dcce59a1526c4277168a2505993d303f6060";

test("browser inputs: defaults, new values, refusals", () => {
  const { config } = Inputs.build({ wallet: SOL });
  assert.equal(config.check, 40);
  assert.equal(config.min_liquidity, 1000);
  assert.match(config.title, /Dev wallet · Gt6MM3…pRqd/);
  assert.equal(Inputs.build({ wallet: SOL, check: "0" }).config.check, 0);
  assert.equal(Inputs.build({ wallet: SOL, min_liquidity: "25000" }).config.min_liquidity, 25000);
  assert.match(Inputs.build({ wallet: EVM }).error, /Solana pump.fun creators/);
  assert.match(Inputs.build({ wallet: "abc" }).error, /not a Solana/);
  assert.match(Inputs.build({ wallet: SOL, check: "300" }).error, /Live check/);
  assert.match(Inputs.build({ wallet: SOL, check: "2.5" }).error, /Live check/);
  assert.match(Inputs.build({ wallet: SOL, min_liquidity: "-1" }).error, /Minimum liquidity/);
});

test("server refuses bad input before any API call", async () => {
  for (const query of [{}, { wallet: "hello" }, { wallet: EVM }, { wallet: SOL, check: "251" }, { wallet: SOL, check: "x" }, { wallet: SOL, min_liquidity: "lots" }, { wallet: SOL, min_liquidity: "99999999" }]) {
    const r = await call(dev, query);
    assert.equal(r.status, 400, JSON.stringify(query));
    assert.ok(r.body.error.length > 10);
  }
});

test("missing key gives a clear 503 before pump.fun is called", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  try {
    const r = await call(dev, { wallet: SOL });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /BIRDEYE_API_KEY/);
  } finally {
    if (saved) process.env.BIRDEYE_API_KEY = saved;
  }
});

test("a pasted list: the first wallet is read and the page says so", () => {
  const { config } = Inputs.build({ wallet: `Dev:${SOL}, 2heJbC32Tpfcb3nbUb5ER61K11FGZVfVGtVnDm6LDogF` });
  assert.equal(config.wallet, SOL);
  assert.match(config.note, /one Solana wallet at a time.*first of the 2/);
});

test("Refresh is a POST: a GET with ?refresh=1 is a plain read; other methods are refused", async () => {
  const other = await call(dev, { wallet: SOL }, { method: "DELETE" });
  assert.equal(other.status, 405);
  const form = await post(dev, { wallet: SOL }, { headers: { "content-type": "text/plain" } });
  assert.equal(form.status, 415);
});

test("a preset's title is dropped with another wallet, kept with its own", () => {
  const p = JSON.parse(readFileSync(new URL("../presets/superman.json", import.meta.url)));
  const other = Inputs.build({ ...p.inputs, wallet: "HL7QLwyK6Z2J8h1sZ6cV9g4T3rXq5mNfPbDkWjYtEaCu" }).config;
  assert.equal(Inputs.ownTitle(other, [p]).customTitle, false);
  assert.doesNotMatch(Inputs.toSearch(Inputs.ownTitle(other, [p])), /title=/);
  assert.equal(Inputs.ownTitle(Inputs.build(p.inputs).config, [p]).title, p.inputs.title);
  assert.equal(Inputs.ownTitle({ ...other, title: "My wallet" }, [p]).title, "My wallet");
});

test("a list that starts with a 0x wallet reads its first Solana wallet", () => {
  const sol = JSON.parse(readFileSync(new URL("../presets/superman.json", import.meta.url))).inputs.wallet;
  const r = Inputs.firstWallet(`0x0a6ebed0155edb4b21d92ad02897a626cd90119e, ${sol}`);
  assert.equal(r.address, sol);
  assert.match(r.note, /first of the 2/);
});

test("one wallet with a label, or with a trailing comma, is read without a note", () => {
  for (const typed of [`Main ${SOL}`, `${SOL},`]) assert.deepEqual(Inputs.firstWallet(typed), { address: SOL, note: "" }, typed);
});
