// The /api/holders route with Birdeye stubbed (offline), plus one live smoke per preset (needs the key).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import handler from "../api/holders.mjs";
import { call, stubFetch, ok, hasKey } from "./helpers.mjs";

const MINT = "4U4U8oXwDyVXGeTffMXds4NAgBgLFwq3wNvTCRTSpump";
const withKey = async (fn) => {
  const saved = process.env.BIRDEYE_API_KEY;
  process.env.BIRDEYE_API_KEY = "test-key";
  try { return await fn(); } finally { if (saved === undefined) delete process.env.BIRDEYE_API_KEY; else process.env.BIRDEYE_API_KEY = saved; }
};

test("bad input answers 400 before any API call", async () => {
  let calls = 0;
  const restore = stubFetch(async () => { calls += 1; return ok({}); });
  try {
    assert.equal((await call(handler, { query: { address: "nope" } })).status, 400);
    assert.equal((await call(handler, { query: { address: MINT, chain: "bsc" } })).status, 400);
    assert.equal((await call(handler, { method: "POST", query: { address: MINT } })).status, 405);
  } finally { restore(); }
  assert.equal(calls, 0);
});

test("missing key answers 503 with a message", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  try {
    const r = await call(handler, { query: { address: MINT } });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /BIRDEYE_API_KEY/);
  } finally { if (saved !== undefined) process.env.BIRDEYE_API_KEY = saved; }
});

test("reads overview + holder pages and stops at a short page", async () => {
  const seen = [];
  const restore = stubFetch(async (url) => {
    const u = new URL(url);
    seen.push(u.searchParams.has("offset") ? `${u.pathname}@${u.searchParams.get("offset")}` : u.pathname);
    if (u.pathname === "/defi/token_overview") return ok({ symbol: "TJR", name: "Test", totalSupply: 1000, holder: 3, logoURI: "https://gmgn.ai/x.png" });
    return ok({ items: [{ owner: "a", ui_amount: 500 }, { owner: "b", ui_amount: 100 }] });
  });
  try {
    const r = await withKey(() => call(handler, { query: { address: MINT } }));
    assert.equal(r.status, 200, r.body?.error);
    assert.equal(r.body.holders.length, 2);
    assert.equal(r.body.token.supply, 1000);
    assert.equal(r.body.token.logo, null, "gmgn-hosted logo is dropped");
    assert.deepEqual(seen, ["/defi/token_overview", "/defi/v3/token/holder@0"]);
  } finally { restore(); }
});

test("an address Birdeye does not know answers 404", async () => {
  const restore = stubFetch(async () => ok({ items: [] }));
  try {
    const r = await withKey(() => call(handler, { query: { address: MINT } }));
    assert.equal(r.status, 404);
    assert.match(r.body.error, /token mint, not a wallet/);
  } finally { restore(); }
});

const presets = JSON.parse(readFileSync(new URL("../presets/index.json", import.meta.url))).presets
  .map((id) => JSON.parse(readFileSync(new URL(`../presets/${id}.json`, import.meta.url))));
for (const preset of presets) {
  test(`live: preset ${preset.id} maps holders`, { skip: !hasKey && "BIRDEYE_API_KEY not set" }, async () => {
    const r = await call(handler, { query: { address: preset.inputs.address, chain: preset.inputs.chain } });
    assert.equal(r.status, 200, r.body?.error);
    assert.ok(r.body.holders.length > 0);
    assert.ok(r.body.token.supply > 0);
  });
}
