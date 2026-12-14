// Inputs that were never presets: a small and a large quote token, an invalid address, a token with no
// markets, and bad parameters. Live checks need BIRDEYE_API_KEY and are skipped without it.
process.env.PAIR_SCAN_PAGES ||= "60"; // keep test builds small: the census continues on later builds
import { test } from "node:test";
import assert from "node:assert/strict";
import { call, callLive, hasKey } from "./helpers.mjs";
import { fromQuery, parseThemes } from "../api/_lib/inputs.mjs";

// one function serves every view (api/pair.mjs), so one census serves them all
const { default: pair } = await import("../api/pair.mjs");
const snapshot = (req, res) => pair({ ...req, query: { ...req.query, view: "snapshot" } }, res);
const leaderboard = (req, res) => pair({ ...req, query: { ...req.query, view: "leaderboard" } }, res);
const moves = (req, res) => pair({ ...req, query: { ...req.query, view: "moves" } }, res);
const start = (query) => callLive(snapshot, {}, { method: "POST", body: query }); // the Watch button
const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };

const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm"; // small: ~3,300 markets, one build reads them all
const USD1 = "USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB"; // large: ~218,000 markets, read across many builds
const NOTHING = "So11111111111111111111111111111111111111113"; // valid base58, no markets on Birdeye

test("invalid inputs are rejected with a message, before any API call", async () => {
  const bad = [
    { quote: "" },
    { quote: "not-an-address" },
    { quote: "0x6982508145454ce325ddbe47a25d4ec3d2311933" },
    { quote: WIF, chain: "ethereum" },
    { quote: WIF, themes: "Frogs=" },
    { quote: WIF, themes: "Frogs=a" },
    { quote: WIF, themes: Array.from({ length: 9 }, (_, i) => `T${i}=word${i}`).join(";") },
    { quote: WIF, search: "pepe" }, // search words need a theme
    { quote: WIF, since: "yesterday-ish" },
    { quote: WIF, baselines: "not a date|label" },
    { quote: WIF, sides: "left" },
    { preset: "nope" },
  ];
  for (const query of bad) {
    const r = await callLive(snapshot, query);
    assert.equal(r.status, 400, JSON.stringify(query));
    assert.ok(r.body.error.length > 10, JSON.stringify(query));
  }
  assert.equal((await call(leaderboard, { preset: "ttwo-gta6", sort: "random" })).status, 400);
  assert.equal((await call(leaderboard, { preset: "anthropic-prestocks", cat: "coin" })).status, 400);
  assert.equal((await call(pair, { view: "nope", preset: "ttwo-gta6" })).status, 400);
  assert.equal((await call(pair, { view: "leaderboard", preset: "ttwo-gta6" }, { method: "POST" })).status, 405);
  assert.equal((await call(pair, { preset: "ttwo-gta6" }, { method: "DELETE" })).status, 405);
});

test("a URL alone never starts a new quote token's census: every view answers 409 until a POST starts it", async () => {
  const NEVER = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"; // valid, never started in this process
  for (const route of [snapshot, leaderboard, moves]) {
    const r = await call(route, { quote: NEVER, baselines: "2026-11-19T14:30:00Z|open" });
    assert.equal(r.status, 409);
    assert.equal(r.body.needs_start, true);
    assert.match(r.body.error, /Press Watch/);
  }
});

test("starting a census is limited per visitor (heavy guard); presets stay plain GETs", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY; // no Birdeye call: each start stops at the missing key after the guard
  try {
    const headers = { "x-forwarded-for": "203.0.113.9" };
    const statuses = [];
    for (let i = 0; i < 7; i++) statuses.push((await call(snapshot, {}, { method: "POST", headers, body: { quote: WIF, title: `try ${i}` } })).status);
    assert.deepEqual(statuses, [503, 503, 503, 503, 503, 503, 429]);
    assert.equal((await call(snapshot, { preset: "ttwo-gta6" }, { headers })).status, 503);
  } finally {
    if (saved) process.env.BIRDEYE_API_KEY = saved;
  }
});

test("theme words become case- and space-insensitive rules", () => {
  const [t] = parseThemes("Frog King=frog king|pepe");
  const cfg = fromQuery({ quote: WIF, themes: "Frog King=frog king|pepe" });
  assert.equal(t.id, "frog-king");
  assert.ok(cfg.themes[0].re.test("FROGKING"));
  assert.ok(cfg.themes[0].re.test("Pepe Classic"));
  assert.ok(!cfg.themes[0].re.test("dog"));
});

test("missing key gives a clear 503", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  try {
    for (const route of [snapshot, leaderboard, moves]) {
      const r = await call(route, { preset: "anthropic-prestocks" });
      assert.equal(r.status, 503);
      assert.match(r.body.error, /BIRDEYE_API_KEY/);
    }
  } finally {
    if (saved) process.env.BIRDEYE_API_KEY = saved;
  }
});

test("small quote token (WIF) with two themes: the census completes over a few builds", live, async () => {
  const query = { quote: WIF, themes: "Dogs=dog|inu|wif;Cats=cat|kitty", search: "dogwifhat", title: "WIF Pair Watch" };
  // the page polls while the census is read; each build continues from the last page read
  let r;
  const read = [];
  for (let i = 0; i < 10; i++) {
    r = i === 0 ? await start(query) : await callLive(snapshot, query);
    assert.equal(r.status, 200, r.body?.error);
    read.push(r.body.meta.census.pages_read);
    if (r.body.meta.census.complete) break;
  }
  assert.equal(r.body.meta.census.complete, true, `pages read per build: ${read.join(", ")}`);
  assert.ok(read.every((n, i) => i === 0 || n >= read[i - 1]), "the census only moves forward");
  assert.equal(r.body.quote.symbol.replace("$", ""), "WIF");
  assert.deepEqual(r.body.categories.map((c) => c.id), ["dogs", "cats", "other"]);
  assert.equal(r.body.config.copy.title, "WIF Pair Watch");
  assert.ok(r.body.totals.tokens > 0, "coins paired with WIF");
  // the same census and rules, asked for with another title: the title is the request's own
  const other = await callLive(snapshot, { ...query, title: "Dog Watch" });
  assert.equal(other.status, 200, other.body?.error);
  assert.equal(other.body.config.copy.title, "Dog Watch");
  const page = await callLive(leaderboard, { ...query, cat: "dogs", sort: "new" });
  assert.equal(page.status, 200, page.body?.error);
  assert.ok(page.body.rows.every((row) => row.category === "dogs"));
});

test("large quote token (USD1): the first build answers with a partial census, capped in pages", live, async () => {
  const r = await start({ quote: USD1 });
  assert.equal(r.status, 200, r.body?.error);
  const c = r.body.meta.census;
  assert.equal(c.complete, false);
  assert.ok(c.pages_read > 0 && c.pages_read < c.pages_total);
  assert.ok(c.pages_total <= c.max_pages, "the census reads at most max_pages");
  assert.equal(c.capped, c.pages_listed > c.max_pages);
  assert.equal(r.headers["cache-control"], "no-store");
  assert.ok(r.body.leaderboard.length > 0);
});

test("a token with no markets answers 200 with an empty census", live, async () => {
  const r = await start({ quote: NOTHING });
  assert.equal(r.status, 200, r.body?.error);
  assert.equal(r.body.meta.census.complete, true);
  assert.equal(r.body.totals.tokens, 0);
  assert.equal(r.body.leaderboard.length, 0);
});
