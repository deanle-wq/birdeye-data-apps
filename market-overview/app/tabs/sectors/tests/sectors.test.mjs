// One smoke test per preset, inputs that were never presets, bad input, and the calculations on fixed samples.
// Live checks need BIRDEYE_API_KEY (DefiLlama needs no key).
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import sectors from "../api/sectors.mjs";
import { attachRevenue, rowFromBatch, rowFromList, totals } from "../api/_lib/sectors.mjs";
import { parseAddress } from "../api/_lib/providers/defillama.mjs";
import { clear } from "../api/_lib/cache.mjs";
import { call, hasKey } from "./helpers.mjs";

const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };
const dir = new URL("../presets/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("index.json", dir)));
const presets = index.presets.map((id) => JSON.parse(readFileSync(new URL(`${id}.json`, dir))));
const query = (i) => ({ chain: i.chain, tokens: (i.tokens || []).join(","), top: i.top ?? "", protocols: (i.protocols || []).join(",") });

test("preset files are complete", () => {
  assert.ok(index.presets.includes(index.default));
  assert.deepEqual(index.presets, ["solana-privacy", "top-volume", "pools-trade", "standard-reserve"]);
  for (const p of presets) {
    assert.ok(p.inputs.chain && (p.inputs.tokens.length || p.inputs.top), p.id);
  }
});

for (const p of presets) {
  test(`preset ${p.id} (${p.inputs.chain}) returns a board`, live, async () => {
    const r = await call(sectors, query(p.inputs));
    assert.equal(r.status, 200, r.body?.error);
    assert.ok(r.body.rows.length > 0, "rows");
    assert.ok(r.body.rows.some((row) => row.volume_24h > 0), "some 24h volume");
    if (p.inputs.top) assert.equal(r.body.mode, "top-volume");
    if (p.inputs.protocols.length) {
      assert.equal(r.body.revenue.provider, "defillama");
      assert.ok(r.body.totals.revenue_24h >= 0);
    } else {
      assert.equal(r.body.revenue, null);
    }
  });
}

test("bad input is refused before any API call", async () => {
  const cases = [
    {},
    { chain: "solana" },
    { chain: "dogechain", top: "5" },
    { chain: "solana", tokens: "0x1111111111111111111111111111111111111111" },
    { chain: "robinhood", tokens: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" },
    { chain: "solana", top: "0" },
    { chain: "solana", top: "51" },
    { chain: "solana", top: "5", protocols: "Not A Slug!" },
    { chain: "base", tokens: Array.from({ length: 51 }, (_, n) => `0x${String(n).padStart(40, "0")}`).join(",") },
  ];
  for (const q of cases) {
    const r = await call(sectors, q);
    assert.equal(r.status, 400, JSON.stringify(q));
    assert.ok(r.body.error.length > 10);
  }
});

test("missing key gives a clear 503", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  try {
    const r = await call(sectors, { chain: "solana", top: "3" });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /BIRDEYE_API_KEY/);
  } finally {
    if (saved) process.env.BIRDEYE_API_KEY = saved;
  }
});

test("rows, churn flags, revenue matching and totals on a fixed sample", () => {
  const a = rowFromList({ address: "A", symbol: "AAA", price: 2, volume_24h_usd: 1000, liquidity: 500, market_cap: 10000 });
  const b = rowFromBatch("0xB", { volume_24h_usd: 90000, price: 1 }, { liquidity: 100, market_cap: 50 }, { symbol: "BBB" });
  const c = rowFromBatch("C", { volume_24h_usd: 70 }, { liquidity: 0 }, null);
  assert.equal(rowFromBatch("D", null, null, null), null, "unknown address");
  assert.deepEqual([a.flags, b.flags, c.flags], [[], ["churn"], ["no-pool"]]);
  assert.equal(a.v_to_l, 2);
  const protocols = [
    { slug: "a-proto", name: "A Proto", token_address: "A", total24h: 10, total7d: 70, total30d: 300 },
    { slug: "no-token", name: "No Token", token_address: null, total24h: 5, total7d: 35, total30d: 150 },
    { slug: "gone", error: "DefiLlama does not track revenue for this protocol." },
  ];
  const { unmatched } = attachRevenue([a, b, c], protocols, "solana");
  assert.deepEqual(a.revenue, { protocols: ["A Proto"], total24h: 10, total7d: 70, total30d: 300 });
  assert.equal(b.revenue, null);
  assert.deepEqual(unmatched.map((p) => p.slug), ["no-token", "gone"]);
  const t = totals([a, b, c], protocols);
  assert.deepEqual([t.tokens, t.counted, t.flagged, t.volume_24h, t.revenue_24h, t.revenue_30d], [3, 1, 2, 1000, 15, 450]);
  assert.equal(totals([a], null).revenue_24h, null, "no provider, no revenue total");
});

test("DefiLlama token addresses parse with and without a chain prefix", () => {
  assert.deepEqual(parseAddress("solana:HuAXPyDWDaMYFKuwQHpqL1oPnj93zdzWmtvFGzCeCUa7"), { chain: "solana", address: "HuAXPyDWDaMYFKuwQHpqL1oPnj93zdzWmtvFGzCeCUa7" });
  assert.deepEqual(parseAddress("0xabc"), { chain: "ethereum", address: "0xabc" });
  assert.equal(parseAddress("-"), null);
  assert.equal(parseAddress(null), null);
});

/* ── who may start a Birdeye read (offline: fake key, stubbed fetch) ── */

/** Stubs fetch with Birdeye-shaped batch answers and a fake key; returns the list of called paths. */
function fakeBirdeye() {
  const saved = { fetch: globalThis.fetch, key: process.env.BIRDEYE_API_KEY };
  const calls = [];
  process.env.BIRDEYE_API_KEY = "test-key-not-real";
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    calls.push(u.pathname);
    const list = (u.searchParams.get("list_address") || "").split(",").filter(Boolean);
    const data = u.pathname === "/defi/v3/token/list"
      ? { items: [{ address: "A".repeat(44), symbol: "AAA", price: 1, volume_24h_usd: 10, liquidity: 100, market_cap: 1000 }] }
      : Object.fromEntries(list.map((a) => [a, { volume_24h_usd: 10, price: 1, liquidity: 100, market_cap: 1000, symbol: "T" }]));
    return new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { "content-type": "application/json" } });
  };
  clear();
  return {
    calls,
    restore() {
      globalThis.fetch = saved.fetch;
      if (saved.key) process.env.BIRDEYE_API_KEY = saved.key;
      else delete process.env.BIRDEYE_API_KEY;
      clear();
    },
  };
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const mint = (n) => `${BASE58[n % 58]}${BASE58[Math.floor(n / 58) % 58]}${"1".repeat(30)}pump`;

test("a GET is kept 60 s per input; refresh=1 adds no calls; POST reads live", async () => {
  const fake = fakeBirdeye();
  try {
    const q = { chain: "solana", tokens: [mint(1), mint(2)].join(",") };
    assert.equal((await call(sectors, q)).status, 200);
    const spent = fake.calls.length;
    assert.equal(spent, 3, "trade, market and meta batch");
    const again = await call(sectors, { ...q, refresh: "1" });
    assert.equal(again.status, 200);
    assert.match(again.headers["cache-control"], /s-maxage=60/);
    assert.equal(fake.calls.length, spent, "refresh=1 on a GET is served from the cache");
    const live = await call(sectors, q, { method: "POST" });
    assert.equal(live.status, 200);
    assert.equal(live.headers["cache-control"], "no-store");
    assert.equal(fake.calls.length, spent * 2);
  } finally {
    fake.restore();
  }
});

test("a board over 20 tokens: a GET answers 409 without calling Birdeye; the POST runs under the heavy limit", async () => {
  const fake = fakeBirdeye();
  try {
    const q = { chain: "solana", tokens: Array.from({ length: 45 }, (_, n) => mint(n)).join(",") };
    const refused = await call(sectors, q);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.start_required, true);
    assert.equal(refused.body.calls, 9);
    assert.equal(refused.body.limits.wide_tokens, 20);
    assert.equal(fake.calls.length, 0);
    const ip = { "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 200) + 1}` };
    for (let n = 1; n <= 6; n += 1) assert.equal((await call(sectors, q, { method: "POST", headers: ip })).status, 200, `POST ${n}`);
    assert.equal(fake.calls.length, 6 * 9);
    const over = await call(sectors, q, { method: "POST", headers: ip });
    assert.equal(over.status, 429);
    assert.equal(fake.calls.length, 6 * 9, "refused before any call");
    assert.equal((await call(sectors, q, { headers: ip })).status, 200, "a GET serves the last minute's read");
    assert.equal((await call(sectors, { chain: "solana", tokens: Array.from({ length: 51 }, (_, n) => mint(n)).join(",") }, { method: "POST" })).status, 400, "51 tokens is over the hard cap");
    assert.equal((await call(sectors, q, { method: "DELETE" })).status, 405);
  } finally {
    fake.restore();
  }
});
