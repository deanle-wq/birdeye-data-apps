// Inputs and refusals: no network. Bad input answers 400 before any API call; a missing key answers 503.
import { test } from "node:test";
import assert from "node:assert/strict";
import compare from "../api/compare.mjs";
import timeline from "../api/timeline.mjs";
import { parse } from "../api/_lib/inputs.mjs";
import { call } from "./helpers.mjs";

const NVDA = "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC";
const NOW = Date.parse("2026-12-07T12:00:00Z") / 1000;

function withEnv(values, fn) {
  const saved = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  Object.entries(values).forEach(([k, v]) => (v == null ? delete process.env[k] : (process.env[k] = v)));
  return Promise.resolve(fn()).finally(() => Object.entries(saved).forEach(([k, v]) => (v == null ? delete process.env[k] : (process.env[k] = v))));
}

test("defaults: robinhood, last 4 days, peers found by search, no pool or marker", () => {
  const cfg = parse({ token: NVDA, ticker: "nvda" }, NOW);
  assert.equal(cfg.chain, "robinhood");
  assert.equal(cfg.ticker, "NVDA");
  assert.deepEqual(cfg.peers, []);
  assert.equal(cfg.to, NOW);
  assert.equal(cfg.to - cfg.from, 4 * 86400);
  assert.equal(cfg.pool, null);
  assert.equal(cfg.marker, null);
});

test("dates, peers off, marker, a future end clipped to now", () => {
  const cfg = parse({ token: NVDA, ticker: "BRK-B", peers: "off", from: "2026-11-06", to: "2030-01-01", marker: "2026-11-08T20:12:00Z|CNBC publishes the story" }, NOW);
  assert.equal(cfg.ticker, "BRK-B");
  assert.equal(cfg.peers, null);
  const listed = parse({ token: NVDA, ticker: "NVDA", peers: `solana:${"So1".padEnd(43, "1")}, base:0x${"a".repeat(40)}` }, NOW);
  assert.deepEqual(listed.peers.map((p) => p.chain), ["solana", "base"]);
  assert.equal(cfg.from, Date.parse("2026-11-06T00:00:00Z") / 1000);
  assert.equal(cfg.to, NOW);
  assert.deepEqual(cfg.marker, { t: Date.parse("2026-11-08T20:12:00Z") / 1000, label: "CNBC publishes the story" });
});

test("bad input is refused with 400 before any API call", async () => {
  const cases = [
    {},
    { token: NVDA },
    { token: "0x123", ticker: "NVDA" },
    { token: NVDA, ticker: "NVDA", chain: "dogechain" },
    { token: NVDA, ticker: "NVDA", chain: "solana" },
    { token: NVDA, ticker: "NV DA!" },
    { token: NVDA, ticker: "NVDA", peers: "xyz:NVDA" },
    { token: NVDA, ticker: "NVDA", peers: "base:0x12" },
    { token: NVDA, ticker: "NVDA", peers: Array(5).fill(`base:0x${"a".repeat(40)}`).join(",") },
    { token: NVDA, ticker: "NVDA", pool: "not-a-pool" },
    { token: NVDA, ticker: "NVDA", from: "6 Nov 2026" },
    { token: NVDA, ticker: "NVDA", from: "2026-11-10", to: "2026-11-06" },
    { token: NVDA, ticker: "NVDA", from: "2026-08-01", to: "2026-11-06" },
    { token: NVDA, ticker: "NVDA", from: "2031-01-01" },
    { token: NVDA, ticker: "NVDA", marker: "yesterday|x" },
    { token: "<script>", ticker: "NVDA" },
  ];
  for (const query of cases) {
    const r = await call(compare, query);
    assert.equal(r.status, 400, JSON.stringify(query));
    assert.ok(r.body.error.length > 10, r.body.error);
  }
});

test("missing key gives a clear 503", async () => {
  await withEnv({ BIRDEYE_API_KEY: null }, async () => {
    const r = await call(compare, { token: NVDA, ticker: "NVDA" });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /BIRDEYE_API_KEY/);
  });
});

test("timeline: other chains and a registry that is off hide the section with a reason", async () => {
  const other = await call(timeline, { chain: "solana" });
  assert.equal(other.status, 200);
  assert.equal(other.body.available, false);
  assert.match(other.body.reason, /Robinhood Chain only/);
  await withEnv({ ROBINHOOD_REGISTRY: "0" }, async () => {
    const off = await call(timeline, { chain: "robinhood", token: NVDA });
    assert.equal(off.body.available, false);
    assert.match(off.body.reason, /registry/);
  });
  const bad = await call(timeline, { chain: "robinhood", token: "0x12" });
  assert.equal(bad.status, 400);
});
