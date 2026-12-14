// The optional Hyperliquid perp reference (`perp` input), with Birdeye and Hyperliquid stubbed (offline),
// plus one live run on the preset window (needs the key).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import compare from "../api/compare.mjs";
import { parse } from "../api/_lib/inputs.mjs";
import { call, hasKey } from "./helpers.mjs";

const NVDA = "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC";
const FROM = Date.parse("2026-11-07T00:00:00Z") / 1000; // a Saturday: the US market is closed all day
const json = (body, status = 200) => ({ ok: status < 400, status, headers: { get: () => null }, json: async () => body });

async function run(perpAnswer, query) {
  const saved = { fetch: globalThis.fetch, key: process.env.BIRDEYE_API_KEY };
  process.env.BIRDEYE_API_KEY = "test-key";
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.hostname === "api.hyperliquid.xyz") return perpAnswer(JSON.parse(init.body));
    if (u.pathname === "/defi/v3/ohlcv") {
      return json({ success: true, data: { items: Array.from({ length: 12 }, (_, i) => ({ unix_time: FROM + i * 300, c: 100 + i, v_usd: 1 })) } });
    }
    if (u.pathname === "/defi/v3/search") return json({ success: true, data: { items: [] } });
    return json({ success: true, data: null });
  };
  try {
    return await call(compare, { token: NVDA, ticker: "NVDA", from: "2026-11-07T00:00:00Z", to: "2026-11-07T01:00:00Z", ...query });
  } finally {
    globalThis.fetch = saved.fetch;
    if (saved.key === undefined) delete process.env.BIRDEYE_API_KEY; else process.env.BIRDEYE_API_KEY = saved.key;
  }
}

test("perp input: empty or off → Birdeye reference; a market name is kept; junk is refused", () => {
  assert.equal(parse({ token: NVDA, ticker: "NVDA" }).perp, null);
  assert.equal(parse({ token: NVDA, ticker: "NVDA", perp: "off" }).perp, null);
  assert.equal(parse({ token: NVDA, ticker: "NVDA", perp: "xyz:NVDA" }).perp, "xyz:NVDA");
  assert.throws(() => parse({ token: NVDA, ticker: "NVDA", perp: "<script>" }), (e) => e.status === 400);
});

test("with perp set, the Hyperliquid candles are the reference", async () => {
  const r = await run((body) => json(Array.from({ length: 12 }, (_, i) => ({ t: (FROM + i * 300) * 1000, c: String(101 + i) }))), { perp: "xyz:NVDA" });
  assert.equal(r.status, 200, r.body?.error);
  assert.equal(r.body.reference.provider, "hyperliquid");
  assert.equal(r.body.reference.symbol, "xyz:NVDA");
  assert.equal(r.body.reference.peers, null);
  assert.match(r.body.source, /Hyperliquid xyz:NVDA/);
  assert.ok(r.body.rows.some((row) => row[2] != null), "reference drawn");
});

test("when Hyperliquid has no candles, the Birdeye reference is used and a warning says so", async () => {
  const r = await run(() => json({}, 500), { perp: "xyz:NOPE" });
  assert.equal(r.status, 200, r.body?.error);
  assert.match(r.body.warnings[0], /Hyperliquid had no xyz:NOPE candles/);
  assert.equal(r.body.reference, null, "no Birdeye peers in the stub either");
});

const presets = JSON.parse(readFileSync(new URL("../presets/index.json", import.meta.url), "utf8")).presets
  .map((id) => JSON.parse(readFileSync(new URL(`../presets/${id}.json`, import.meta.url), "utf8")));
test("live: the preset window against the xyz:NVDA perp", { skip: !hasKey && "BIRDEYE_API_KEY not set" }, async () => {
  const p = presets[0];
  const r = await call(compare, { ...p.inputs, pool: undefined, perp: "xyz:NVDA", refresh: "1" });
  assert.equal(r.status, 200, r.body?.error);
  assert.equal(r.body.reference?.provider, "hyperliquid", JSON.stringify(r.body.warnings));
  assert.ok(r.body.stretches.length >= 1, "weekend stretch measured against the perp");
});
