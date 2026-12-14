// Input guards, refusals and normalisers. No network: every test runs without a key.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isAllowedPath } from "../api/_lib/birdeye.mjs";
import * as inputs from "../api/_lib/inputs.mjs";
import { pickMarkets, pickOverview, securityFlags } from "../api/_lib/profile.mjs";
import profile from "../api/profile.mjs";
import chart from "../api/chart.mjs";
import config from "../api/config.mjs";
import { call, ok, stubFetch } from "./helpers.mjs";

const SOL = "PreANxuXjsy2pvisWWMNB6YaJNzr7681wJJr2rHsfTh";
const EVM = "0x7a848a5a8169aa6a2f603d056a749f924f504444";
const noUpstream = () => stubFetch(async () => { throw new Error("upstream must not be called"); });
async function withKey(fn) {
  const saved = process.env.BIRDEYE_API_KEY;
  process.env.BIRDEYE_API_KEY = saved || "test-key";
  try { return await fn(); } finally { if (saved) process.env.BIRDEYE_API_KEY = saved; else delete process.env.BIRDEYE_API_KEY; }
}

test("chain, address and range validation", () => {
  assert.equal(inputs.chain(""), "solana");
  assert.equal(inputs.chain("BSC"), "bsc");
  assert.throws(() => inputs.chain("tron"), /not a supported chain/);
  assert.equal(inputs.address(SOL, "solana"), SOL);
  assert.equal(inputs.address(EVM, "bsc"), EVM);
  assert.throws(() => inputs.address(EVM, "solana"), /Chain menu/);
  assert.throws(() => inputs.address(SOL, "ethereum"), /0x and 40 hex/);
  assert.throws(() => inputs.address("", "solana"), /Enter a token address/);
  assert.equal(inputs.range(""), "7D");
  assert.equal(inputs.range("30d"), "30D");
  assert.throws(() => inputs.range("5Y"), /Range must be one of/);
});

test("the Birdeye client only reaches the five profile endpoints", () => {
  assert.equal(isAllowedPath("GET", "/defi/price"), true);
  assert.equal(isAllowedPath("GET", "/defi/token_overview"), true);
  assert.equal(isAllowedPath("GET", "/defi/ohlcv"), true);
  assert.equal(isAllowedPath("GET", "/defi/v2/markets"), true);
  assert.equal(isAllowedPath("GET", "/defi/token_security"), true);
  assert.equal(isAllowedPath("GET", "/defi/token_overview/../../wallet/v2/pnl/details"), false);
  assert.equal(isAllowedPath("GET", "/wallet/v2/pnl/multiple"), false);
  assert.equal(isAllowedPath("POST", "/defi/token_overview"), false);
});

test("routes refuse bad input with 400 before any API call", async () => {
  const restore = noUpstream();
  try {
    await withKey(async () => {
      for (const query of [{ address: "" }, { address: "nope" }, { address: EVM }, { address: SOL, chain: "tron" }, { address: SOL, chain: "base" }]) {
        const r = await call(profile, { query });
        assert.equal(r.status, 400, JSON.stringify(query));
        assert.ok(r.body.error);
      }
      const r = await call(chart, { query: { address: SOL, range: "10Y" } });
      assert.equal(r.status, 400);
      assert.match(r.body.error, /Range must be one of/);
    });
  } finally { restore(); }
});

test("wrong method answers 405; a missing key gives a clear 503", async () => {
  assert.equal((await call(profile, { method: "POST" })).status, 405);
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  const restore = noUpstream();
  try {
    const r = await call(profile, { query: { address: SOL } });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /BIRDEYE_API_KEY is not set/);
    const c = await call(config);
    assert.equal(c.body.has_key, false);
    assert.deepEqual(c.body.ranges, ["1D", "7D", "30D", "1Y"]);
  } finally { restore(); if (saved) process.env.BIRDEYE_API_KEY = saved; }
});

test("an unknown token answers 404; security 'not supported' becomes a note; Scaled UI multiplier is read", async () => {
  await withKey(async () => {
    let restore = stubFetch(async () => ok({}));
    try {
      const r = await call(profile, { query: { address: SOL } });
      assert.equal(r.status, 404);
      assert.match(r.body.error, /no market data/);
    } finally { restore(); }
    restore = stubFetch(async (url) => {
      const path = new URL(url).pathname;
      if (path === "/defi/token_security") return { ok: false, status: 400, json: async () => ({ success: false, message: "Chain solana x is not supported yet" }) };
      if (path === "/defi/price") return ok({ isScaledUiToken: true, multiplier: 5, scaledValue: 109 });
      if (path === "/defi/v2/markets") return ok({ total: 1, items: [{ address: "pool", name: "SPCX-SOL", source: "Raydium", liquidity: 10, volume24h: 2 }] });
      return ok({ name: "SpaceX", symbol: "SPACEX", price: 800, holder: 12 });
    });
    try {
      const r = await call(profile, { query: { address: SOL } });
      assert.equal(r.status, 200, r.body.error);
      assert.equal(r.body.overview.holders, 12);
      assert.equal(r.body.security, null);
      assert.match(r.body.security_note, /no security scan/);
      assert.equal(r.body.markets.items[0].source, "Raydium");
      assert.equal(r.body.scaled_ui, true);
      assert.equal(r.body.multiplier, 5, "Scaled UI multiplier reaches the page for the chart");
    } finally { restore(); }
  });
});

test("normalisers keep numbers and map security flags per chain family", () => {
  const o = pickOverview({ price: "1.5", holder: 10, extensions: { website: "https://x.test", twitter: "javascript:alert(1)" } });
  assert.equal(o.price, 1.5);
  assert.deepEqual(o.links, { website: "https://x.test" }, "only http(s) links survive");
  const sol = securityFlags({ mutableMetadata: true, freezeable: null, jupStrictList: true, top10HolderPercent: 0.6 }, "solana");
  assert.deepEqual(sol.map((f) => [f.label, f.level]), [["Mutable metadata", "warn"], ["Jupiter strict list", "ok"], ["Top 10 holders", "warn"]]);
  const evm = securityFlags({ isHoneypot: "0", isOpenSource: "1", isMintable: "1", buyTax: "0", sellTax: "0.05" }, "bsc");
  assert.deepEqual(evm.map((f) => [f.label, f.value, f.level]), [["Honeypot", "No", "ok"], ["Open source", "Yes", "ok"], ["Mintable", "Yes", "warn"], ["Buy tax", "0.00%", "ok"], ["Sell tax", "5.00%", "warn"]]);
  assert.deepEqual(securityFlags({}, "solana"), []);
  assert.equal(pickMarkets({ items: [{ base: { symbol: "A" }, quote: { symbol: "B" } }] }).items[0].name, "A-B");
});
