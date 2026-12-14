// The engine and the /api/early-buyers route with Birdeye (and the RPC) stubbed, offline,
// plus one live smoke per preset (needs BIRDEYE_API_KEY).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import handler from "../api/early-buyers.mjs";
import { buyRow, earlyWallets, status, summarise } from "../api/_lib/early.mjs";
import { call, stubFetch, ok, hasKey } from "./helpers.mjs";

const MINT = "4U4U8oXwDyVXGeTffMXds4NAgBgLFwq3wNvTCRTSpump";
const TCC = "0x5dca35e149721d7fa598fdb6f239f5e3e4227777";
const T0 = 1796051002;
const trade = (owner, ts, amount, token = MINT, extra = {}) => ({
  tx_hash: `tx-${owner}-${ts}`, log_index: 1, block_unix_time: ts, block_number: ts, owner, volume_usd: amount / 100, source: "pump",
  from: { address: "So11111111111111111111111111111111111111112", ui_amount: 1 }, to: { address: token, decimals: 6, ui_amount: amount, ui_change_amount: amount }, ...extra,
});
const env = async (vars, fn) => {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.entries(vars).forEach(([k, v]) => (v === undefined ? delete process.env[k] : (process.env[k] = v)));
  try { return await fn(); } finally { Object.entries(saved).forEach(([k, v]) => (v === undefined ? delete process.env[k] : (process.env[k] = v))); }
};

test("buyRow reads the token leg whichever side it is on", () => {
  const row = trade("w1", T0 + 5, 500);
  assert.equal(buyRow(row, MINT, "solana").amount, 500);
  const flipped = { ...row, from: row.to, to: row.from };
  assert.equal(buyRow(flipped, MINT, "solana").amount, 500);
  assert.equal(buyRow({ ...trade("0xABC", T0, 7, TCC.toUpperCase()) }, TCC, "bsc").owner, "0xabc");
});

test("earlyWallets: ordered by first buy, sums repeat buys, cuts to N in wallets mode", () => {
  const buys = [
    { owner: "b", ts: T0 + 20, li: 0, amount: 5, usd: 1 },
    { owner: "a", ts: T0 + 10, li: 0, amount: 3, usd: 1 },
    { owner: "a", ts: T0 + 30, li: 0, amount: 2, usd: 1 },
    { owner: "c", ts: T0 + 40, li: 0, amount: 1, usd: 1 },
  ];
  const all = earlyWallets(buys, "minutes", 5);
  assert.deepEqual(all.map((w) => [w.rank, w.address, w.buys, w.bought]), [[1, "a", 2, 5], [2, "b", 1, 5], [3, "c", 1, 1]]);
  assert.equal(earlyWallets(buys, "wallets", 2).length, 2);
});

test("status thresholds", () => {
  assert.equal(status(100, 150), "added");
  assert.equal(status(100, 100), "holding");
  assert.equal(status(100, 99), "holding");
  assert.equal(status(100, 50), "trimmed");
  assert.equal(status(100, 0.5), "exited");
  assert.equal(status(100, null), "unknown");
});

test("summarise: shares of supply and kept-of-bought capped per wallet", () => {
  const rows = [
    { bought: 100, now: 300, usd: 1, status: "added" },
    { bought: 100, now: 0, usd: 1, status: "exited" },
    { bought: 100, now: null, usd: 1, status: "unknown" },
  ];
  const s = summarise(rows, 1000, 2);
  assert.equal(s.bought_pct, 30);
  assert.equal(s.kept_of_bought_pct, 50);
  assert.equal(s.now_pct, 30);
  assert.equal(s.now_usd, 600);
  assert.deepEqual(s.counts, { added: 1, holding: 0, trimmed: 0, exited: 1, unknown: 1 });
});

test("bad input answers 400 before any API call; missing key 503", async () => {
  let calls = 0;
  const restore = stubFetch(async () => { calls += 1; return ok({}); });
  try {
    for (const query of [{ address: "nope" }, { address: TCC, chain: "solana" }, { address: MINT, mode: "wallets", n: "500" }, { address: MINT, from: "soon" }]) {
      assert.equal((await call(handler, { query })).status, 400, JSON.stringify(query));
    }
  } finally { restore(); }
  assert.equal(calls, 0);
  await env({ BIRDEYE_API_KEY: undefined }, async () => {
    const r = await call(handler, { query: { address: MINT } });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /BIRDEYE_API_KEY/);
  });
});

test("Solana: first N wallets, balances from balance-change", async () => {
  const paths = [];
  const restore = stubFetch(async (url) => {
    const u = new URL(url);
    paths.push(u.pathname);
    if (u.pathname === "/defi/token_overview") return ok({ symbol: "TJR", name: "Test", totalSupply: 1_000_000, price: 0.01, decimals: 6 });
    if (u.pathname === "/defi/token_creation_info") return ok({ blockUnixTime: T0, txHash: "create" });
    if (u.pathname === "/defi/v3/token/txs") {
      const from = Number(u.searchParams.get("after_time"));
      return ok({ items: from < T0 + 60 ? [trade("w3", T0 + 50, 300), trade("w1", T0 + 2, 100), trade("w2", T0 + 9, 200), trade("w1", T0 + 30, 50)] : [], has_next: false });
    }
    if (u.pathname === "/wallet/v2/balance-change") {
      const raw = { w1: 150_000_000, w2: 0, w3: 100_000_000 }[u.searchParams.get("address")];
      return ok({ items: [{ post_balance: String(raw), token_info: { decimals: 6 } }] });
    }
    throw new Error(`unexpected ${u.pathname}`);
  });
  try {
    const r = await env({ BIRDEYE_API_KEY: "test" }, () => call(handler, { query: { address: MINT, mode: "wallets", n: "2" } }));
    assert.equal(r.status, 200, r.body?.error);
    assert.deepEqual(r.body.wallets.map((w) => [w.address, w.bought, w.now, w.status]), [["w1", 150, 150, "holding"], ["w2", 200, 0, "exited"]]);
    assert.equal(r.body.balance_source, "birdeye");
    assert.ok(Math.abs(r.body.summary.bought_pct - 0.035) < 1e-12);
    assert.equal(paths.filter((p) => p === "/wallet/v2/balance-change").length, 2);
  } finally { restore(); }
});

test("EVM with the RPC provider off: buyers listed, balances unknown, with a note", async () => {
  const restore = stubFetch(async (url) => {
    const u = new URL(url);
    if (u.pathname === "/defi/token_overview") return ok({ symbol: "TCC", totalSupply: 1e9, decimals: 18 });
    if (u.pathname === "/defi/token_creation_info") return ok({ blockUnixTime: T0, slot: 136634917 });
    if (u.pathname === "/defi/v3/token/txs") return ok({ items: [trade("0xAAA", T0 + 55, 1e6, TCC)], has_next: false });
    throw new Error(`unexpected ${url}`);
  });
  try {
    const r = await env({ BIRDEYE_API_KEY: "test", EVM_RPC: "0" }, () => call(handler, { query: { address: TCC, chain: "bsc", n: "1" } }));
    assert.equal(r.status, 200, r.body?.error);
    assert.equal(r.body.wallets[0].address, "0xaaa");
    assert.equal(r.body.wallets[0].status, "unknown");
    assert.equal(r.body.balance_source, null);
    assert.match(r.body.notes.join(" "), /EVM_RPC=0/);
  } finally { restore(); }
});

test("no buys in the window answers 404 with a hint", async () => {
  const restore = stubFetch(async (url) => {
    const u = new URL(url);
    if (u.pathname === "/defi/token_overview") return ok({ symbol: "X" });
    if (u.pathname === "/defi/token_creation_info") return ok({ blockUnixTime: T0 });
    return ok({ items: [], has_next: false });
  });
  try {
    const r = await env({ BIRDEYE_API_KEY: "test" }, () => call(handler, { query: { address: MINT, n: "1" } }));
    assert.equal(r.status, 404);
    assert.match(r.body.error, /No buys found in the first 1 minutes/);
  } finally { restore(); }
});

const presets = JSON.parse(readFileSync(new URL("../presets/index.json", import.meta.url))).presets
  .map((id) => JSON.parse(readFileSync(new URL(`../presets/${id}.json`, import.meta.url))));
for (const preset of presets) {
  test(`live: preset ${preset.id} lists early buyers`, { skip: !hasKey && "BIRDEYE_API_KEY not set", timeout: 120_000 }, async () => {
    const { address, chain, mode, n } = preset.inputs;
    const r = await call(handler, { query: { address, chain, mode, n: String(n) } });
    assert.equal(r.status, 200, r.body?.error);
    assert.ok(r.body.wallets.length > 0);
    assert.equal(r.body.window.start, preset.reference_values.created_ts);
  });
}

test("a swap reported twice (router row + launchpad row) counts once", async () => {
  const twin = (li, source) => trade("0xBBB", T0 + 60, 2_000_000, TCC, { tx_hash: "0xsame", log_index: li, source });
  const restore = stubFetch(async (url) => {
    const u = new URL(url);
    if (u.pathname === "/defi/token_overview") return ok({ symbol: "TCC", totalSupply: 1e9, decimals: 18 });
    if (u.pathname === "/defi/token_creation_info") return ok({ blockUnixTime: T0 });
    if (u.pathname === "/defi/v3/token/txs") return ok({ items: [twin(7, "0xEBAe860A555c1c7976E74aCd32f509F66F9B7e35"), twin(19, "flap")], has_next: false });
    throw new Error(`unexpected ${url}`);
  });
  try {
    const r = await env({ BIRDEYE_API_KEY: "test", EVM_RPC: "0" }, () => call(handler, { query: { address: TCC, chain: "bsc", n: "2" } }));
    assert.equal(r.status, 200, r.body?.error);
    assert.equal(r.body.wallets[0].buys, 1);
    assert.equal(r.body.wallets[0].bought, 2_000_000);
  } finally { restore(); }
});
