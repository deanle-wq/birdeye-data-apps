// Input guards, refusals and the merge of top traders with wallet PnL. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isAllowedPath } from "../api/_lib/birdeye.mjs";
import * as inputs from "../api/_lib/inputs.mjs";
import traders from "../api/traders.mjs";
import wallet from "../api/wallet.mjs";
import config from "../api/config.mjs";
import { call, ok, stubFetch } from "./helpers.mjs";

const LAPTOP = "0xb095274743941e953c746f9c228da9c18bb6ec29";
const W1 = "0xd460B4182ED80992d498290BCBC6b60e95dE181b";
const W2 = "0xB1e2c361cF6AcA3d1dd5449eA5A1BFCE96d89019";
const SOL = "So11111111111111111111111111111111111111112";
const noUpstream = () => stubFetch(async () => { throw new Error("upstream must not be called"); });
async function withKey(fn) {
  const saved = process.env.BIRDEYE_API_KEY;
  process.env.BIRDEYE_API_KEY = saved || "test-key";
  try { return await fn(); } finally { if (saved) process.env.BIRDEYE_API_KEY = saved; else delete process.env.BIRDEYE_API_KEY; }
}

test("board options: defaults, valid values and refusals", () => {
  assert.deepEqual(inputs.board({}), { time_frame: "24h", sort_by: "volume", sort_type: "desc", limit: 50 });
  assert.deepEqual(inputs.board({ time_frame: "7D", sort_by: "total_pnl", sort_type: "asc", limit: "100" }), { time_frame: "7d", sort_by: "total_pnl", sort_type: "asc", limit: 100 });
  for (const q of [{ limit: "5" }, { limit: "110" }, { limit: "25" }, { limit: "x" }, { time_frame: "2y" }, { sort_by: "pnl" }, { sort_type: "up" }]) {
    assert.throws(() => inputs.board(q), inputs.InputError, JSON.stringify(q));
  }
  assert.throws(() => inputs.address(LAPTOP, "solana"), /Chain menu/);
  assert.throws(() => inputs.address("abc", "base", "wallet"), /not a base wallet address/);
});

test("the Birdeye client reaches only top_traders and current wallet PnL (no legacy /v2/wallet/pnl)", () => {
  assert.equal(isAllowedPath("GET", "/defi/v2/tokens/top_traders"), true);
  assert.equal(isAllowedPath("GET", "/wallet/v2/pnl/multiple"), true);
  assert.equal(isAllowedPath("GET", "/v2/wallet/pnl"), false);
  assert.equal(isAllowedPath("GET", "/v2/wallet/token_pnl"), false);
  assert.equal(isAllowedPath("GET", "/wallet/v2/pnl/multiple/../details"), false);
});

test("routes refuse bad input with 400 before any API call; 405 and missing key are clear", async () => {
  const restore = noUpstream();
  try {
    await withKey(async () => {
      for (const query of [{ address: "" }, { address: LAPTOP }, { address: LAPTOP, chain: "base", limit: "7" }, { address: SOL, chain: "tron" }]) {
        const r = await call(traders, { query });
        assert.equal(r.status, 400, JSON.stringify(query));
        assert.ok(r.body.error);
      }
      const w = await call(wallet, { query: { address: LAPTOP, chain: "base", wallet: SOL } });
      assert.equal(w.status, 400);
      assert.match(w.body.error, /wallet address/);
    });
  } finally { restore(); }
  assert.equal((await call(traders, { method: "POST" })).status, 405);
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  try {
    const r = await call(traders, { query: { address: LAPTOP, chain: "base" } });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /BIRDEYE_API_KEY is not set/);
    assert.equal((await call(config)).body.has_key, false);
  } finally { if (saved) process.env.BIRDEYE_API_KEY = saved; }
});

test("traders are paged by 10, deduplicated and joined to PnL case-insensitively on EVM", async () => {
  const calls = [];
  const restore = stubFetch(async (url) => {
    const u = new URL(url);
    calls.push(`${u.pathname}?${u.searchParams}`);
    if (u.pathname === "/defi/v2/tokens/top_traders") {
      const offset = Number(u.searchParams.get("offset"));
      if (offset === 0) return ok({ items: [{ owner: W1, tags: [], volumeUsd: 10, totalPnl: -1, tradeBuy: 1, tradeSell: 0 }, { owner: W2, tags: ["sniper-bot"], volumeUsd: 5, totalPnl: 2 }] });
      return ok({ items: [{ owner: W1.toLowerCase(), volumeUsd: 1 }] });
    }
    assert.equal(u.searchParams.get("wallets").split(",").length, 2, "one PnL batch for both wallets");
    return ok({ token_metadata: { symbol: "LAPTOP", name: "Laptop" }, data: { [W1.toLowerCase()]: { pnl: { total_usd: -80, realized_profit_usd: -1, unrealized_usd: -79 }, counts: { total_trade: 3 } } } });
  });
  try {
    await withKey(async () => {
      const r = await call(traders, { query: { address: LAPTOP, chain: "base", limit: "20", sort_by: "total_pnl" } });
      assert.equal(r.status, 200, r.body.error);
      assert.equal(calls.filter((c) => c.startsWith("/defi/v2/tokens/top_traders")).length, 2);
      assert.ok(calls.every((c) => !c.startsWith("/defi/v2/tokens/top_traders") || c.includes("limit=10")));
      assert.equal(r.body.traders.length, 2, "duplicate wallet across pages dropped");
      assert.equal(r.body.token.symbol, "LAPTOP");
      assert.equal(r.body.traders[0].pnl.total, -80);
      assert.equal(r.body.traders[1].pnl, null, "no record stays null, never zero");
      assert.equal(r.body.traders[1].window_pnl, 2);
    });
  } finally { restore(); }
});

test("a failed PnL call keeps the board with a note", async () => {
  const restore = stubFetch(async (url) => {
    if (new URL(url).pathname === "/defi/v2/tokens/top_traders") return ok({ items: [{ owner: W1 }] });
    return { ok: false, status: 403, json: async () => ({ success: false }) };
  });
  try {
    await withKey(async () => {
      const r = await call(traders, { query: { address: LAPTOP, chain: "base", limit: "10" } });
      assert.equal(r.status, 200);
      assert.equal(r.body.traders.length, 1);
      assert.match(r.body.pnl_note, /unavailable/);
    });
  } finally { restore(); }
});
