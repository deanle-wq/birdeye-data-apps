// Inputs that were never presets, bad values, and a missing key. No network calls.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import flow from "../api/flow.mjs";
import { call, post } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const Inputs = require("../inputs.js");

const SOL = "Gt6MM3JA2HeJRU7x6tp5yUBVZrTFeMscs6S5gg8BpRqd";
const MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const EVM = "0xb0e9dcce59a1526c4277168a2505993d303f6060";

test("browser inputs: defaults, SOL alias, clock settings, refusals", () => {
  const { config } = Inputs.build({ wallet: SOL });
  assert.equal(config.direction, "out");
  assert.equal(config.hours, 24);
  assert.equal(config.token, "");
  assert.match(config.title, /Wallet flow · Gt6MM3…pRqd/);
  assert.equal(Inputs.build({ wallet: SOL, token: "sol" }).config.token, "SOL");
  assert.equal(Inputs.build({ wallet: SOL, destination: "OKX", gap: "48" }).config.gap, 48);
  assert.equal(Inputs.apiQuery(Inputs.build({ wallet: SOL, direction: "both", token: MINT, hours: "6" }).config).get("token"), MINT);
  assert.match(Inputs.build({ wallet: EVM }).error, /Solana wallets only/);
  assert.match(Inputs.build({ wallet: SOL, direction: "sideways" }).error, /Direction/);
  assert.match(Inputs.build({ wallet: SOL, hours: "0" }).error, /Window/);
  assert.match(Inputs.build({ wallet: SOL, hours: "5000" }).error, /Window/);
  assert.match(Inputs.build({ wallet: SOL, token: "USDC" }).error, /mint/);
  assert.match(Inputs.build({ wallet: SOL, destination: "<b>" }).error, /Destination/);
  assert.match(Inputs.build({ wallet: SOL, direction: "in", destination: "Kraken" }).error, /direction out or both/);
  assert.match(Inputs.build({ wallet: SOL, destination: SOL }).error, /itself/);
});

test("server refuses bad input before any API call", async () => {
  const bad = [
    {},
    { wallet: "hello" },
    { wallet: EVM },
    { wallet: SOL, direction: "up" },
    { wallet: SOL, token: "USDC" },
    { wallet: SOL, hours: "1.5" },
    { wallet: SOL, hours: "99999" },
    { wallet: SOL, destination: "x" },
    { wallet: SOL, destination: "Kraken", direction: "in" },
    { wallet: SOL, destination: SOL },
    { wallet: SOL, destination: "Kraken", gap: "0" },
    { wallet: SOL, exclude: "<script>" },
  ];
  for (const query of bad) {
    const r = await call(flow, query);
    assert.equal(r.status, 400, JSON.stringify(query));
    assert.ok(r.body.error.length > 10);
  }
});

test("missing key gives a clear 503", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  try {
    const r = await call(flow, { wallet: SOL });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /BIRDEYE_API_KEY/);
  } finally {
    if (saved) process.env.BIRDEYE_API_KEY = saved;
  }
});

function withStub(fetchFn, fn) {
  return async () => {
    const realFetch = globalThis.fetch;
    const savedKey = process.env.BIRDEYE_API_KEY;
    process.env.BIRDEYE_API_KEY = "test";
    globalThis.fetch = fetchFn;
    try { await fn(); } finally {
      globalThis.fetch = realFetch;
      if (savedKey) process.env.BIRDEYE_API_KEY = savedKey; else delete process.env.BIRDEYE_API_KEY;
    }
  };
}
const empty = async () => new Response(JSON.stringify({ success: true, data: { items: [], has_next: false } }), { status: 200 });

test("a pasted list: the first wallet is read and the page says so", () => {
  const { config } = Inputs.build({ wallet: `Main:${SOL}, ${MINT}` });
  assert.equal(config.wallet, SOL);
  assert.match(config.note, /one Solana wallet at a time.*first of the 2/);
  assert.equal(Inputs.build({ wallet: `Main:${SOL}` }).config.note, "");
  assert.equal(Inputs.build({ wallet: SOL }).config.wallet, SOL);
});

test("a link alone does not start a read: GET answers 409 needs_run, without calling Birdeye", withStub(async () => { throw new Error("no call expected"); }, async () => {
  const r = await call(flow, { wallet: SOL, hours: "720", refresh: "1" });
  assert.equal(r.status, 409);
  assert.equal(r.body.needs_run, true);
  assert.match(r.body.error, /Load flow/);
  assert.equal(r.headers["cache-control"], "no-store");
  const bad = await call(flow, { preset: "../../.env" });
  assert.equal(bad.status, 400);
}));

test("POST runs the read; a GET for the same inputs then gets the saved answer", withStub(empty, async () => {
  const run = await post(flow, { wallet: SOL, hours: 6 });
  assert.equal(run.status, 200, run.body?.error);
  assert.equal(run.headers["cache-control"], "no-store");
  const again = await call(flow, { wallet: SOL, hours: "6", direction: "out", refresh: "1", x: "1" }, { keep: true });
  assert.equal(again.status, 200);
  assert.equal(again.body.saved, true);
  assert.equal(again.body.generated_at, run.body.generated_at);
}));

test("a POST must be JSON (a link or another site's form cannot start a read)", withStub(empty, async () => {
  const form = await post(flow, { wallet: SOL }, { headers: { "content-type": "application/x-www-form-urlencoded" } });
  assert.equal(form.status, 415);
  const other = await call(flow, { wallet: SOL }, { method: "PUT" });
  assert.equal(other.status, 405);
}));

test("runs are limited per visitor each hour (heavy guard)", withStub(empty, async () => {
  const headers = { "x-forwarded-for": "203.0.113.7" };
  const codes = [];
  for (let i = 0; i < 7; i += 1) codes.push((await post(flow, { wallet: SOL, hours: i + 1 }, { headers })).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 200, 429]);
}));

test("a preset's title is dropped with another wallet, kept with its own", () => {
  const p = JSON.parse(readFileSync(new URL("../presets/binance-sol-hot-wallet.json", import.meta.url)));
  const other = Inputs.build({ ...p.inputs, wallet: "HL7QLwyK6Z2J8h1sZ6cV9g4T3rXq5mNfPbDkWjYtEaCu" }).config;
  assert.equal(Inputs.ownTitle(other, [p]).customTitle, false);
  assert.doesNotMatch(Inputs.toSearch(Inputs.ownTitle(other, [p])), /title=/);
  assert.equal(Inputs.ownTitle(Inputs.build(p.inputs).config, [p]).title, p.inputs.title);
  assert.equal(Inputs.ownTitle({ ...other, title: "My wallet" }, [p]).title, "My wallet");
});

test("a list that starts with a 0x wallet reads its first Solana wallet", () => {
  const sol = JSON.parse(readFileSync(new URL("../presets/binance-sol-hot-wallet.json", import.meta.url))).inputs.wallet;
  const r = Inputs.firstWallet(`0x0a6ebed0155edb4b21d92ad02897a626cd90119e, ${sol}`);
  assert.equal(r.address, sol);
  assert.match(r.note, /first of the 2/);
});

test("one wallet with a label, or with a trailing comma, is read without a note", () => {
  for (const typed of [`Main ${SOL}`, `${SOL},`, `Main:${SOL} `]) assert.deepEqual(Inputs.firstWallet(typed), { address: SOL, note: "" }, typed);
  assert.match(Inputs.build({ wallet: "not-a-wallet," }).error, /not-a-wallet/);
});

test("a preset's title is dropped when the direction or the destination changes, kept with another window", () => {
  const [binance, kraken] = ["binance-sol-hot-wallet", "pumpfun-fee-to-kraken"].map((id) => JSON.parse(readFileSync(new URL(`../presets/${id}.json`, import.meta.url), "utf8")));
  const titled = (preset, change) => Inputs.ownTitle(Inputs.build({ ...preset.inputs, ...change }).config, [binance, kraken]).title;
  assert.equal(titled(kraken, { hours: 720 }), kraken.inputs.title);
  assert.notEqual(titled(kraken, { destination: "Binance" }), kraken.inputs.title);
  assert.notEqual(titled(binance, { direction: "in" }), binance.inputs.title);
});

test("a mistyped address is refused, never cut short and read as another one", () => {
  const good = "8DfHuYFv7VQ6wgcGtVDN2vtFn5ezF52hHNtPWYcqm8hU";
  const typo = `${good.slice(0, 38)}0${good.slice(39)}`; // a zero typed where a letter belongs
  assert.equal(Inputs.build({ wallet: good }).error, undefined);
  assert.match(Inputs.build({ wallet: typo }).error, /not a Solana wallet address/);
  // the same pattern in every wallet tab, page side and server side
  const files = ["flow", "dev", "pnl", "new-buys", "together", "portfolio"].map((tab) => `../../${tab}/inputs.js`);
  files.push("../../together/api/_lib/inputs.mjs");
  for (const file of files) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8").match(/const FIND_RX = \/(.+)\/;/)[1];
    const find = (text) => text.match(new RegExp(source))?.[0];
    assert.equal(find(`Whale: ${good}`), good, file);
    assert.equal(find(`https://solscan.io/account/${good}?tab=tx`), good, file);
    assert.equal(find(typo), undefined, file);
    assert.equal(find(`${EVM}g`), undefined, file);
    assert.equal(find(`Desk:${EVM},`), EVM, file);
  }
});
