// Inputs that were never presets: list parsing, bad addresses, an empty wallet, a provider outage, a missing key.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import portfolio from "../api/portfolio.mjs";
import { call, hasKey, post } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const Inputs = require("../inputs.js");
const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };

const SOL = "6FYwko4PVrbTuVaPyqcD8e6gquvx5yXnEBjvUMcfKv9b"; // a cohort wallet that is not in any preset
const EMPTY = "JEDbPsQTKL6UxkZwccJSiuvv73MkHLdppzVgRcej8zWx"; // valid format, never used
const EVM = "0xb0e9dcce59a1526c4277168a2505993d303f6060"; // the 0x wallet of the same cohort wallet

test("wallet lists: labels before or after, commas or new lines, duplicates dropped", () => {
  const upper = `0x${EVM.slice(2).toUpperCase()}`;
  const { wallets, problems } = Inputs.parseWallets(`Main ${SOL}\n${EVM} trading, ${SOL}; ${upper}`);
  assert.deepEqual(problems, []);
  assert.deepEqual(wallets.map((w) => [w.label, w.kind]), [["Main", "solana"], ["trading", "evm"]]);
});

test("wallet lists: entries without an address are reported, the rest kept", () => {
  const { wallets, problems } = Inputs.parseWallets(`hello\n${SOL}\n0x123`);
  assert.equal(wallets.length, 1);
  assert.equal(problems.length, 2);
});

test("wallet lists: capped at 20 with a message", () => {
  const many = Array.from({ length: 25 }, (_, i) => `0x${String(i + 1).padStart(40, "0")}`).join("\n");
  const { wallets, problems } = Inputs.parseWallets(many);
  assert.equal(wallets.length, Inputs.MAX_WALLETS);
  assert.match(problems.join(" "), /Up to 20/);
});

test("URL form round-trips labels and addresses", () => {
  const { wallets } = Inputs.parseWallets(`Main ${SOL}\n${EVM}`);
  const again = Inputs.parseWallets(Inputs.toParam(wallets)).wallets;
  assert.deepEqual(again.map((w) => [w.label, w.address]), wallets.map((w) => [w.label, w.address]));
});

test("invalid addresses are refused before any API call", async () => {
  for (const wallet of ["", "hello", "0x123", "<script>", `${SOL}!`, "x".repeat(60)]) {
    const r = await call(portfolio, { wallet });
    assert.equal(r.status, 400, wallet);
    assert.ok(r.body.error.length > 10);
  }
});

test("a Solana wallet outside the presets loads", live, async () => {
  const r = await call(portfolio, { wallet: SOL });
  assert.equal(r.status, 200, r.body?.error);
  assert.equal(r.body.portfolios.solana.status, "ready");
});

test("a wallet with no history answers 200 with no holdings", live, async () => {
  const r = await call(portfolio, { wallet: EMPTY });
  assert.equal(r.status, 200, r.body?.error);
  assert.equal(r.body.portfolios.solana.items.length, 0);
});

test("an 0x wallet answers 200 with no holdings and says why, without any call", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("no call expected"); };
  try {
    const r = await call(portfolio, { wallet: EVM });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.portfolios, {});
    assert.match(r.body.note, /Solana wallets only/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("missing key gives a clear 503 for Solana wallets", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  try {
    const r = await call(portfolio, { wallet: SOL });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /BIRDEYE_API_KEY/);
  } finally {
    if (saved) process.env.BIRDEYE_API_KEY = saved;
  }
});

// A stub Birdeye: every holdings page is full (100 rows), so a read only stops at its cap.
function stubFullPages(fn) {
  return async () => {
    const realFetch = globalThis.fetch;
    const savedKey = process.env.BIRDEYE_API_KEY;
    process.env.BIRDEYE_API_KEY = "test";
    const calls = { pages: 0 };
    globalThis.fetch = async (url) => {
      const u = new URL(url);
      if (u.pathname === "/wallet/v2/current-net-worth") {
        calls.pages += 1;
        const offset = Number(u.searchParams.get("offset"));
        const items = Array.from({ length: 100 }, (_, i) => ({ address: `T${offset + i}`, symbol: "X", name: "X", logo_uri: "x", amount: 1, price: 1, value: 1 }));
        return new Response(JSON.stringify({ success: true, data: { total_value: 1, items } }), { status: 200 });
      }
      return new Response(JSON.stringify({ success: true, data: {} }), { status: 200 });
    };
    try { await fn(calls); } finally {
      globalThis.fetch = realFetch;
      if (savedKey) process.env.BIRDEYE_API_KEY = savedKey; else delete process.env.BIRDEYE_API_KEY;
    }
  };
}

test("a link reads at most 1,000 holdings (10 pages); ?refresh=1 does not skip the saved answer", stubFullPages(async (calls) => {
  const r = await call(portfolio, { wallet: SOL });
  assert.equal(r.status, 200, r.body?.error);
  assert.equal(calls.pages, 10);
  assert.equal(r.body.portfolios.solana.items.length, 1000);
  assert.equal(r.body.portfolios.solana.capped_at, 1000);
  assert.match(r.body.read_all, /large job/);
  const again = await call(portfolio, { wallet: SOL, refresh: "1" }, { keep: true });
  assert.equal(again.status, 200);
  assert.equal(calls.pages, 10, "served from the saved answer");
  const fresh = await post(portfolio, { wallet: SOL }, { keep: true });
  assert.equal(fresh.status, 200);
  assert.equal(calls.pages, 20, "Refresh (POST) reads again, with the same cap");
}));

test("Read all holdings (POST full) reads to 10,000 and is limited per visitor each hour", stubFullPages(async (calls) => {
  const r = await post(portfolio, { wallet: SOL, full: true });
  assert.equal(r.status, 200, r.body?.error);
  assert.equal(calls.pages, 100);
  assert.equal(r.body.read_all, null);
  const headers = { "x-forwarded-for": "203.0.113.9" };
  const codes = [];
  for (let i = 0; i < 7; i += 1) codes.push((await post(portfolio, { wallet: SOL, full: true }, { headers })).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 200, 429]);
  const plain = await post(portfolio, { wallet: SOL }, { headers });
  assert.equal(plain.status, 200, "a plain refresh is not a large job");
}));

test("a preset's title is dropped with other wallets, kept with its own", () => {
  const p = JSON.parse(readFileSync(new URL("../presets/fomo-top5.json", import.meta.url)));
  const other = [{ label: "", address: "HL7QLwyK6Z2J8h1sZ6cV9g4T3rXq5mNfPbDkWjYtEaCu" }];
  assert.equal(Inputs.ownTitle(p.inputs.title, other, [p]), Inputs.DEFAULT_TITLE);
  assert.equal(Inputs.ownTitle(p.inputs.title, p.inputs.wallets, [p]), p.inputs.title);
  assert.equal(Inputs.ownTitle("My list", other, [p]), "My list");
});
