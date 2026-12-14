// Inputs that were never presets: an EVM wallet, a short period, an empty wallet, bad values, a missing key.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import pnl from "../api/pnl.mjs";
import { call, hasKey, post } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const Inputs = require("../inputs.js");
const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };

const SOL = "Gt6MM3JA2HeJRU7x6tp5yUBVZrTFeMscs6S5gg8BpRqd"; // a cohort wallet that is not a preset
const EMPTY = "JEDbPsQTKL6UxkZwccJSiuvv73MkHLdppzVgRcej8zWx"; // valid format, never used
const EVM = "0xb0e9dcce59a1526c4277168a2505993d303f6060"; // a cohort 0x wallet that is not a preset

test("browser inputs: Solana gets Solana only; 0x gets the five EVM chains by default", () => {
  assert.deepEqual(Inputs.build({ wallet: SOL }).config.chains, ["solana"]);
  assert.deepEqual(Inputs.build({ wallet: EVM }).config.chains, Inputs.EVM_CHAINS);
  assert.deepEqual(Inputs.build({ wallet: EVM, chains: "base,bsc" }).config.chains, ["bsc", "base"]);
  assert.match(Inputs.build({ wallet: EVM, chains: "solana" }).error, /Unknown chain/);
  assert.match(Inputs.build({ wallet: "0x123" }).error, /not a Solana or 0x/);
  assert.match(Inputs.build({ wallet: SOL, duration: "1y" }).error, /Period/);
  assert.match(Inputs.build({ wallet: SOL }).config.title, /Token PnL · Gt6MM3…pRqd/);
});

test("server refuses bad input before any API call", async () => {
  const bad = [
    {},
    { wallet: "hello" },
    { wallet: "<script>" },
    { wallet: SOL, chain: "bsc" },
    { wallet: EVM, chain: "solana" },
    { wallet: EVM, chain: "tron" },
    { wallet: SOL, duration: "1y" },
    { wallet: SOL, offset: "-5" },
    { wallet: SOL, offset: "abc" },
    { wallet: SOL, offset: "20000" },
  ];
  for (const query of bad) {
    const r = await call(pnl, query);
    assert.equal(r.status, 400, JSON.stringify(query));
    assert.ok(r.body.error.length > 10);
  }
});

test("a Solana wallet outside the presets, last 30 days", live, async () => {
  const r = await call(pnl, { wallet: SOL, duration: "30d" });
  assert.equal(r.status, 200, r.body?.error);
  assert.equal(r.body.duration, "30d");
  assert.deepEqual(r.body.method, { position_scope: "duration_only", pnl_method: "wac" });
});

test("an 0x wallet on BNB Chain uses the EVM method", live, async () => {
  const r = await call(pnl, { wallet: EVM, chain: "bsc" });
  assert.equal(r.status, 200, r.body?.error);
  assert.deepEqual(r.body.method, { position_scope: "cumulative", pnl_method: "net_cash" });
  assert.ok(Array.isArray(r.body.tokens));
});

test("a wallet with no trades answers 200 with no rows", live, async () => {
  const r = await call(pnl, { wallet: EMPTY });
  assert.equal(r.status, 200, r.body?.error);
  assert.equal(r.body.tokens.length, 0);
  assert.equal(r.body.has_more, false);
});

test("missing key gives a clear 503", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  try {
    const r = await call(pnl, { wallet: SOL });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /BIRDEYE_API_KEY/);
  } finally {
    if (saved) process.env.BIRDEYE_API_KEY = saved;
  }
});

test("a pasted list: the first wallet is read and the page says so", () => {
  const { config } = Inputs.build({ wallet: `Main:${SOL}, ${EVM}` });
  assert.equal(config.wallet, SOL);
  assert.match(config.note, /one wallet at a time.*first of the 2/);
  assert.equal(Inputs.build({ wallet: SOL }).config.note, "");
});

test("a GET is answered from the saved answer (extra parameters do not skip it); POST reads fresh", async () => {
  const realFetch = globalThis.fetch;
  const savedKey = process.env.BIRDEYE_API_KEY;
  process.env.BIRDEYE_API_KEY = "test";
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return new Response(JSON.stringify({ success: true, data: { tokens: [], summary: {} } }), { status: 200 }); };
  try {
    const a = await call(pnl, { wallet: SOL });
    assert.equal(a.status, 200, a.body?.error);
    const used = calls;
    const b = await call(pnl, { wallet: SOL, refresh: "1", x: "2" }, { keep: true });
    assert.equal(b.status, 200);
    assert.equal(calls, used, "no new Birdeye call");
    const c = await post(pnl, { wallet: SOL }, { keep: true });
    assert.equal(c.status, 200);
    assert.ok(calls > used, "POST reads again");
    assert.equal(c.headers["cache-control"], "no-store");
  } finally {
    globalThis.fetch = realFetch;
    if (savedKey) process.env.BIRDEYE_API_KEY = savedKey; else delete process.env.BIRDEYE_API_KEY;
  }
});

test("a preset's title is dropped with another wallet, kept with its own", () => {
  const p = JSON.parse(readFileSync(new URL("../presets/fomo-unipcs.json", import.meta.url)));
  const other = Inputs.build({ ...p.inputs, wallet: "HL7QLwyK6Z2J8h1sZ6cV9g4T3rXq5mNfPbDkWjYtEaCu" }).config;
  assert.equal(Inputs.ownTitle(other, [p]).customTitle, false);
  assert.doesNotMatch(Inputs.toSearch(Inputs.ownTitle(other, [p])), /title=/);
  assert.equal(Inputs.ownTitle(Inputs.build(p.inputs).config, [p]).title, p.inputs.title);
  assert.equal(Inputs.ownTitle({ ...other, title: "My wallet" }, [p]).title, "My wallet");
});

test("one wallet with a label, or with a trailing comma, is read without a note", () => {
  for (const typed of [`Main ${SOL}`, `${SOL},`, `Main:${EVM}`]) assert.deepEqual(Inputs.firstWallet(typed), { address: typed.includes(EVM) ? EVM : SOL, note: "" }, typed);
});
