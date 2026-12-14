// Inputs that were never presets: list parsing, refusals before any API call, the engine on fixtures, a missing key.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import together from "../api/together.mjs";
import follow from "../api/follow.mjs";
import { aggregate, scoreToken } from "../api/_lib/consensus.mjs";
import { followThrough, verdictFor } from "../api/_lib/follow.mjs";
import { call, hasKey, post } from "./helpers.mjs";
import { MINT, WALLET, fakeFetch, swap } from "./fixtures.mjs";

const require = createRequire(import.meta.url);
const Inputs = require("../inputs.js");
const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };
const B = "ardinRsN1mNYVeoJWTBsWeYeXvuR9UUDGMsCDKpb6AT";
const C = "B32QbbdDAyhvUQzjcaM5j6ZVKwjCxAwGH5Xgvb9SJqnC";
const EVM = "0xb0e9dcce59a1526c4277168a2505993d303f6060";
const now = Math.floor(Date.now() / 1000);

function withKey(fetchFn, fn) {
  return async () => {
    const realFetch = globalThis.fetch;
    const saved = process.env.BIRDEYE_API_KEY;
    process.env.BIRDEYE_API_KEY = "test";
    globalThis.fetch = fetchFn;
    try { await fn(); } finally {
      globalThis.fetch = realFetch;
      if (saved) process.env.BIRDEYE_API_KEY = saved; else delete process.env.BIRDEYE_API_KEY;
    }
  };
}

test("settings: defaults, valid values kept, bad values reported", () => {
  assert.deepEqual(Inputs.settings({}).values, { hours: 48, min_usd: 50, min_wallets: 2, evm_chain: "bsc" });
  assert.deepEqual(Inputs.settings({ hours: "12", min_usd: "0", min_wallets: "3", evm_chain: "ethereum" }).values, { hours: 12, min_usd: 0, min_wallets: 3, evm_chain: "ethereum" });
  assert.equal(Inputs.settings({ hours: "0", min_wallets: "1", evm_chain: "tron" }).problems.length, 3);
});

test("bad input is refused with 400 before any API call", withKey(async () => { throw new Error("no call expected"); }, async () => {
  const two = `${WALLET},${B}`;
  for (const query of [{ wallets: "" }, { wallets: WALLET }, { wallets: `${WALLET},${WALLET}` }, { wallets: `${WALLET},hello` },
    { wallets: Array.from({ length: 21 }, (_, i) => `0x${String(i + 1).padStart(40, "0")}`).join(",") },
    { wallets: two, hours: "200" }, { wallets: two, min_wallets: "3" }, { wallets: two, min_usd: "-5" }, { wallets: two, evm_chain: "polygon" }]) {
    const r = await call(together, query);
    assert.equal(r.status, 400, JSON.stringify(query).slice(0, 80));
    assert.ok(r.body.error.length > 10);
  }
  for (const query of [{ wallet: "x", token: MINT, t0: now }, { wallet: WALLET, token: EVM, t0: now }, { wallet: WALLET, token: MINT, t0: "soon" },
    { wallet: WALLET, token: MINT, t0: now + 3600 }, { wallet: WALLET, token: MINT, t0: now - 40 * 86400 }]) {
    const r = await call(follow, query);
    assert.equal(r.status, 400, JSON.stringify(query).slice(0, 80));
  }
}));

test("consensus: entry order, price run before each entry, drift since #1, handoff", () => {
  const results = [
    { wallet: { address: WALLET, label: "A" }, chain: "solana", ok: true, items: [swap({ ts: 100, side: "buy", usd: 100, price: 0.01 }), swap({ ts: 500, side: "sell", usd: 300, qty: 1000 })] },
    { wallet: { address: B, label: "B" }, chain: "solana", ok: true, items: [swap({ ts: 200, side: "buy", usd: 100, price: 0.02 })] },
    { wallet: { address: C, label: "" }, chain: "solana", ok: true, items: [swap({ ts: 300, side: "buy", usd: 100, price: 0.03 })] },
  ];
  const { tokens } = aggregate(results, 50);
  const [tok] = [...tokens.values()];
  assert.equal(tok.buyers.size, 3);
  const byAddress = new Map(results.map((r) => [r.wallet.address.toLowerCase(), r.wallet]));
  const row = scoreToken(tok, byAddress, { price: 0.05, market_cap: 1e6 });
  assert.deepEqual(row.sequence.map((s) => s.label), ["A", "B", ""]);
  assert.deepEqual(row.sequence.map((s) => s.ran_before_entry_pct), [0, 100, 200]);
  assert.equal(row.price_drift_pct, 400);
  assert.equal(row.flags.extended, true);
  assert.equal(row.flags.handoff_observed, true);
  assert.equal(row.state, "handoff_observed");
  assert.equal(row.exited_count, 1);
});

test("follow-through: buyers after the buy, wallet sold 80% inside the window → sold", withKey(fakeFetch({
  "/defi/v3/token/txs": (u) => {
    const from = Number(u.searchParams.get("after_time"));
    const to = Number(u.searchParams.get("before_time"));
    const t0 = now - 3600;
    const all = [
      { ...swap({ ts: t0, side: "buy", usd: 100, qty: 1000 }), owner: WALLET },
      { ...swap({ ts: t0 + 30, side: "buy", usd: 400, qty: 2000 }), owner: B, tx_hash: "b1" },
      { ...swap({ ts: t0 + 90, side: "buy", usd: 200, qty: 1000 }), owner: C, tx_hash: "c1" },
      { ...swap({ ts: t0 + 120, side: "sell", usd: 120, qty: 800 }), owner: WALLET, tx_hash: "a2" },
      { ...swap({ ts: t0 + 2400, side: "buy", usd: 999, qty: 1 }), owner: C, tx_hash: "late" },
    ];
    const owner = u.searchParams.get("owner");
    return { items: all.filter((t) => t.block_unix_time >= from && t.block_unix_time <= to && (!owner || t.owner === owner)).reverse(), has_next: false };
  },
}), async () => {
  const r = await call(follow, { wallet: WALLET, token: MINT, t0: String(now - 3600) });
  assert.equal(r.status, 200, r.body?.error);
  assert.equal(r.body.live, false);
  assert.equal(r.body.tail.buyers, 2);
  assert.equal(r.body.tail.buy_usd, 600);
  assert.equal(r.body.leader.sold_pct, 0.8);
  assert.equal(r.body.verdict, "sold");
  assert.equal(r.body.leader.exit_minute, 2);
  assert.equal(r.body.buyers_before_exit, 2);
  assert.equal(r.body.buckets.length, 30);
  assert.equal(verdictFor(0.3), "trim");
  assert.equal(verdictFor(0.1), "hold");
}));

test("follow-through: a buy missing from the token feed gives no verdict, not a guess", withKey(fakeFetch({ "/defi/v3/token/txs": { items: [], has_next: false } }), async () => {
  const r = await followThrough({ wallet: WALLET, token: MINT, t0: now - 600, chain: "solana", now });
  assert.equal(r.found_buy, false);
  assert.equal(r.verdict, null);
  assert.equal(r.live, true);
  assert.equal(r.minutes_covered, 10);
}));

test("one wallet failing is reported and the others still load", withKey(async (url) => {
  const u = new URL(url);
  if (u.searchParams.get("address") === B) return new Response(JSON.stringify({ success: false, message: "boom" }), { status: 400 });
  return new Response(JSON.stringify({ success: true, data: { items: [], has_next: false } }), { status: 200 });
}, async () => {
  const r = await post(together, { wallets: `A:${WALLET},B:${B}` });
  assert.equal(r.status, 200);
  assert.equal(r.body.coverage.wallets_ok, 1);
  assert.equal(r.body.wallets.find((w) => w.address === B).status, "failed");
  assert.deepEqual(r.body.consensus, []);
}));

test("missing key gives a clear 503 on both routes", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  try {
    const a = await call(together, { wallets: `${WALLET},${B}` });
    assert.equal(a.status, 503);
    assert.match(a.body.error, /BIRDEYE_API_KEY/);
    const b = await call(follow, { wallet: WALLET, token: MINT, t0: String(now - 600) });
    assert.equal(b.status, 503);
  } finally {
    if (saved) process.env.BIRDEYE_API_KEY = saved;
  }
});

test("two wallets outside the preset (FOMO #1 Solana + a KOL), 6-hour window, load", live, async () => {
  const r = await post(together, { wallets: `Unipcs:2heJbC32Tpfcb3nbUb5ER61K11FGZVfVGtVnDm6LDogF,Art:CgaA9a1JwAXJyfHuvZ7VW8YfTVRkdiT5mjBBSKcg7Rz5`, hours: "6", min_usd: "20" });
  assert.equal(r.status, 200, r.body?.error);
  assert.equal(r.body.coverage.wallets_queried, 2);
  assert.ok(Array.isArray(r.body.consensus));
});

test("a link alone does not start a list read: GET answers 409 needs_run; POST runs; GET then gets the saved answer", withKey(async () => new Response(JSON.stringify({ success: true, data: { items: [], has_next: false } }), { status: 200 }), async () => {
  const wallets = `A:${WALLET},B:${B}`;
  const link = await call(together, { wallets, refresh: "1" });
  assert.equal(link.status, 409);
  assert.equal(link.body.needs_run, true);
  assert.match(link.body.error, /Find shared buys/);
  const run = await post(together, { wallets });
  assert.equal(run.status, 200, run.body?.error);
  const again = await call(together, { wallets, hours: "48", refresh: "1" }, { keep: true });
  assert.equal(again.status, 200);
  assert.equal(again.body.saved, true);
  assert.equal((await call(together, { preset: "nope" })).status, 400);
}));

test("list reads are limited per visitor each hour (heavy guard)", withKey(async () => new Response(JSON.stringify({ success: true, data: { items: [], has_next: false } }), { status: 200 }), async () => {
  const headers = { "x-forwarded-for": "203.0.113.8" };
  const codes = [];
  for (let i = 0; i < 7; i += 1) codes.push((await post(together, { wallets: `${WALLET},${B}`, hours: i + 1 }, { headers })).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 200, 429]);
}));

test("a preset's title is dropped with other wallets, kept with its own", () => {
  const p = JSON.parse(readFileSync(new URL("../presets/kol-top10.json", import.meta.url)));
  const other = [{ label: "", address: "HL7QLwyK6Z2J8h1sZ6cV9g4T3rXq5mNfPbDkWjYtEaCu" }];
  assert.equal(Inputs.ownTitle(p.inputs.title, other, [p]), Inputs.DEFAULT_TITLE);
  assert.equal(Inputs.ownTitle(p.inputs.title, p.inputs.wallets, [p]), p.inputs.title);
  assert.equal(Inputs.ownTitle("My list", other, [p]), "My list");
});
