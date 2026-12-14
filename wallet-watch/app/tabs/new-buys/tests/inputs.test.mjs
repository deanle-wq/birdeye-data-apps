// Inputs that were never presets: list parsing, bad settings, refusals before any API call, the engine on fixtures, a missing key.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import buys from "../api/buys.mjs";
import { classify } from "../api/_lib/trades.mjs";
import { groupBuys } from "../api/_lib/buys.mjs";
import { call, hasKey } from "./helpers.mjs";
import { MINT, USDC, WALLET, fakeFetch, swap, tokenToToken } from "./fixtures.mjs";

const require = createRequire(import.meta.url);
const Inputs = require("../inputs.js");
const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };
const EVM = "0xb0e9dcce59a1526c4277168a2505993d303f6060";

test("wallet lists: same format as the Portfolio tab (labels, commas or new lines, duplicates dropped)", () => {
  const { wallets, problems } = Inputs.parseWallets(`Main ${WALLET}\n${EVM} trading, ${WALLET}`);
  assert.deepEqual(problems, []);
  assert.deepEqual(wallets.map((w) => [w.label, w.kind]), [["Main", "solana"], ["trading", "evm"]]);
  const again = Inputs.parseWallets(Inputs.toParam(wallets)).wallets;
  assert.deepEqual(again.map((w) => w.address), wallets.map((w) => w.address));
});

test("settings: defaults, valid values kept, bad values reported and replaced", () => {
  assert.deepEqual(Inputs.settings({}).values, { hours: 24, min_usd: 10, per_wallet: 6, evm_chain: "bsc" });
  assert.deepEqual(Inputs.settings({ hours: "6", min_usd: "0", per_wallet: "3", evm_chain: "BASE" }).values, { hours: 6, min_usd: 0, per_wallet: 3, evm_chain: "base" });
  const bad = Inputs.settings({ hours: "500", min_usd: "-1", per_wallet: "2.5", evm_chain: "solana" });
  assert.equal(bad.problems.length, 4);
  assert.deepEqual(bad.values, { hours: 24, min_usd: 10, per_wallet: 6, evm_chain: "bsc" });
});

test("bad input is refused with 400 before any API call", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("no call expected"); };
  try {
    for (const query of [{ wallet: "" }, { wallet: "hello" }, { wallet: "0x123" }, { wallet: `${WALLET}!` },
      { wallet: WALLET, hours: "0" }, { wallet: WALLET, hours: "169" }, { wallet: WALLET, min_usd: "abc" },
      { wallet: WALLET, per_wallet: "50" }, { wallet: EVM, evm_chain: "polygon" }]) {
      const r = await call(buys, query);
      assert.equal(r.status, 400, JSON.stringify(query));
      assert.ok(r.body.error.length > 10);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("classify: buys and sells against SOL or a stablecoin; token-to-token and dust skipped", () => {
  const buy = classify(swap({ ts: 100, side: "buy", usd: 300 }), "solana", 10);
  assert.equal(buy.side, "buy");
  assert.equal(buy.token.address, MINT);
  assert.equal(buy.qty, 1000);
  assert.equal(classify(swap({ ts: 101, side: "sell", usd: 50, quote: USDC }), "solana", 10).side, "sell");
  assert.equal(classify(swap({ ts: 102, side: "buy", usd: 5 }), "solana", 10), null);
  assert.equal(classify(tokenToToken(103), "solana", 0), null);
});

test("groupBuys: one row per token, newest buy first, sells counted against the token", () => {
  const trades = [
    swap({ ts: 100, side: "buy", usd: 100, price: 0.01 }),
    swap({ ts: 200, side: "buy", usd: 50, price: 0.02 }),
    swap({ ts: 300, side: "sell", usd: 120, qty: 500 }),
    swap({ ts: 150, side: "buy", usd: 40, mint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYC" }),
  ].map((tx) => classify(tx, "solana", 0));
  const rows = groupBuys(trades);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].address, MINT);
  assert.equal(rows[0].buys, 2);
  assert.equal(rows[0].buy_usd, 150);
  assert.equal(rows[0].entry_price, 0.01);
  assert.equal(rows[0].sells, 1);
  assert.equal(rows[0].sell_qty, 500);
});

test("route on fixtures: buys in the window, price now and change since entry, per-wallet cap", async () => {
  const now = Math.floor(Date.now() / 1000);
  const realFetch = globalThis.fetch;
  const saved = process.env.BIRDEYE_API_KEY;
  process.env.BIRDEYE_API_KEY = "test";
  globalThis.fetch = fakeFetch({
    "/trader/txs/seek_by_time": { items: [swap({ ts: now - 600, side: "buy", usd: 200, price: 0.01 }), tokenToToken(now - 500)], has_next: false },
    "/defi/v3/token/market-data/multiple": { [MINT]: { price: 0.015, market_cap: 15_000_000, liquidity: 900_000 } },
    "/defi/v3/token/meta-data/multiple": { [MINT]: { symbol: "Jimothy", name: "Jimothy The Raccoon", logo_uri: "https://example.com/j.png" } },
  });
  try {
    const r = await call(buys, { wallet: WALLET, hours: "1", per_wallet: "1" });
    assert.equal(r.status, 200, r.body?.error);
    assert.equal(r.body.chain, "solana");
    assert.equal(r.body.swaps_read, 2);
    assert.equal(r.body.buys.length, 1);
    const [row] = r.body.buys;
    assert.equal(row.symbol, "Jimothy");
    assert.equal(row.market_cap, 15_000_000);
    assert.ok(Math.abs(row.change_since_entry_pct - 50) < 1e-9);
    assert.equal(globalThis.fetch.calls.filter((c) => c.startsWith("/trader/txs/seek_by_time")).length, 1);
    assert.match(globalThis.fetch.calls[0], /before_time=/, "newest first, so a capped wallet keeps its latest buys");
  } finally {
    globalThis.fetch = realFetch;
    if (saved) process.env.BIRDEYE_API_KEY = saved; else delete process.env.BIRDEYE_API_KEY;
  }
});

test("0x wallets are read on the chosen EVM chain", async () => {
  const realFetch = globalThis.fetch;
  const saved = process.env.BIRDEYE_API_KEY;
  process.env.BIRDEYE_API_KEY = "test";
  const chains = [];
  globalThis.fetch = async (url, init) => {
    chains.push(init.headers["x-chain"]);
    return new Response(JSON.stringify({ success: true, data: { items: [], has_next: false } }), { status: 200 });
  };
  try {
    const r = await call(buys, { wallet: EVM, evm_chain: "base" });
    assert.equal(r.status, 200);
    assert.equal(r.body.chain, "base");
    assert.deepEqual(chains, ["base"]);
    assert.deepEqual(r.body.buys, []);
  } finally {
    globalThis.fetch = realFetch;
    if (saved) process.env.BIRDEYE_API_KEY = saved; else delete process.env.BIRDEYE_API_KEY;
  }
});

test("missing key gives a clear 503", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  try {
    const r = await call(buys, { wallet: WALLET });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /BIRDEYE_API_KEY/);
  } finally {
    if (saved) process.env.BIRDEYE_API_KEY = saved;
  }
});

test("a Solana wallet outside the preset, 6-hour window, loads", live, async () => {
  const r = await call(buys, { wallet: "6aXFYXbFob1ZKAEDCcqZnX2vooA3TgEqDoy5dAQbeWoV", hours: "6", min_usd: "50" });
  assert.equal(r.status, 200, r.body?.error);
  assert.ok(Array.isArray(r.body.buys));
  assert.ok(r.body.buys.every((b) => b.last_buy_at >= r.body.window.from));
});

test("the page calls its API with a relative path (it is served under /tabs/new-buys/ in the app)", async () => {
  const { readFileSync } = await import("node:fs");
  const page = readFileSync(new URL("../app.js", import.meta.url), "utf8");
  assert.doesNotMatch(page, /["'`]\/api\//);
  assert.match(page, /fetch\(`api\/buys\?/);
});

test("a preset's title is dropped with other wallets, kept with its own", () => {
  const p = JSON.parse(readFileSync(new URL("../presets/kol-active.json", import.meta.url)));
  const other = [{ label: "", address: "HL7QLwyK6Z2J8h1sZ6cV9g4T3rXq5mNfPbDkWjYtEaCu" }];
  assert.equal(Inputs.ownTitle(p.inputs.title, other, [p]), Inputs.DEFAULT_TITLE);
  assert.equal(Inputs.ownTitle(p.inputs.title, p.inputs.wallets, [p]), p.inputs.title);
  assert.equal(Inputs.ownTitle("My list", other, [p]), "My list");
});
