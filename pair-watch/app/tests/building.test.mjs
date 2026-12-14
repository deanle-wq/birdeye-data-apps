// Offline: a fake Birdeye (fetch stub) with a slow census, to check what a visitor sees on a cold build,
// the census cap, one census for every view, and per-request titles. No network, no key.
process.env.BIRDEYE_API_KEY = "offline-test";
process.env.PAIR_RESPOND_MS = "5000"; // answer after 5 s with what is read so far
process.env.PAIR_SCAN_BUDGET_MS = "5000";
process.env.PAIR_MAX_CENSUS_PAGES = "50"; // 1,000 markets; the fake token lists 1,200
import { test } from "node:test";
import assert from "node:assert/strict";
import { call } from "./helpers.mjs";

const QUOTE = "Fake1111111111111111111111111111111111111111"; // valid base58, never a preset
const TOTAL = 1_200;
const seen = { markets: 0, maxOffset: 0 };
const coin = (i) => `Coin${i}`; // addresses of the fake coins are never validated
const ok = (data, delay = 0) => new Promise((resolve) => setTimeout(() => resolve({ status: 200, ok: true, json: async () => ({ success: true, data }) }), delay));

globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  const p = url.pathname;
  if (p === "/defi/v2/markets") {
    const offset = Number(url.searchParams.get("offset"));
    seen.markets++;
    seen.maxOffset = Math.max(seen.maxOffset, offset);
    const items = [];
    for (let i = offset; i < Math.min(TOTAL, offset + 20); i++) {
      items.push({
        address: `Pool${i}`, source: "Pump Dot Fun",
        base: { address: coin(i), symbol: `C${i}` }, quote: { address: QUOTE, symbol: "FAKE" },
        volume24h: TOTAL - i, liquidity: 1000, trade24h: 5, createdAt: new Date(Date.now() - i * 60_000).toISOString(),
      });
    }
    return ok({ total: TOTAL, items }, 50);
  }
  if (p === "/defi/token_overview") return ok({ symbol: "FAKE", name: "Fake Quote", price: 2, v24hUSD: 1e6, holder: 10 });
  if (p === "/defi/v3/token/meta-data/multiple") {
    const data = {};
    for (const a of url.searchParams.get("list_address").split(",")) data[a] = { symbol: a.slice(0, 6), name: `Name ${a.slice(4, 10)}` };
    return ok(data, 2_000); // slow names: the build runs past the 5 s answer
  }
  if (p.endsWith("/multiple")) return ok({});
  if (p === "/defi/v3/ohlcv") return ok({ items: [] });
  return ok({});
};

const { default: pair } = await import("../api/pair.mjs");
const view = (v, query, options) => call(pair, { view: v, ...query }, options);

test("a cold census answers within the response budget with partial numbers, then completes; capped in pages", async () => {
  const t0 = Date.now();
  const first = await view("snapshot", {}, { method: "POST", body: { quote: QUOTE, title: "First Watch" } });
  assert.ok(Date.now() - t0 < 9_000, "answered while the build runs");
  assert.equal(first.status, 200, first.body?.error);
  assert.equal(first.body.meta.building, true, "says it is still building");
  assert.equal(first.body.meta.census.complete, false);
  assert.equal(first.headers["cache-control"], "no-store");
  assert.ok(first.body.totals.tokens > 0, "partial numbers, not a blank page");

  let r = first;
  for (let i = 0; i < 8 && (r.body.meta.building || !r.body.meta.census.complete); i++) r = await view("snapshot", { quote: QUOTE, title: "Second Watch" });
  assert.equal(r.status, 200, r.body?.error);
  assert.equal(r.body.meta.building, false);
  assert.equal(r.body.meta.census.complete, true);
  const c = r.body.meta.census;
  assert.equal(c.max_pages, 50);
  assert.equal(c.pages_total, 50, "the census reads at most the cap");
  assert.equal(c.pages_listed, 60);
  assert.equal(c.capped, true);
  assert.ok(seen.maxOffset < 1_000, `no market page past the cap (max offset ${seen.maxOffset})`);
  assert.equal(r.body.totals.tokens, 1_000);
  assert.equal(r.body.config.copy.title, "Second Watch", "each request keeps its own title");
});

test("the leaderboard and moves views are served from the same census: no second census", async () => {
  const before = seen.markets;
  const page = await view("leaderboard", { quote: QUOTE, sort: "new", limit: 50 });
  assert.equal(page.status, 200, page.body?.error);
  assert.equal(page.body.total, 1_000);
  assert.equal(page.body.rows.length, 50);
  const mv = await view("moves", { quote: QUOTE, baselines: "2026-11-19T14:30:00Z|open" });
  // another input (with a baseline) on the same quote token: same census, its own build of the rules
  assert.equal(mv.status, 200, mv.body?.error);
  const snap = await view("snapshot", { quote: QUOTE, title: "Third Watch" });
  assert.equal(snap.body.config.copy.title, "Third Watch");
  assert.equal(seen.markets - before <= 50, true, "at most one live scan for the second input, never a new census");
});
