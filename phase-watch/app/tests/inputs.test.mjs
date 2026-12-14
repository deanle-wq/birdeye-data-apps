// Offline: input checks and refusals for both routes (no Birdeye call), presets, and the card builder.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { call } from "./helpers.mjs";
import feed from "../api/feed.mjs";
import tag from "../api/tag.mjs";
import { feedInputs, tagInputs, MAX_TOKENS } from "../api/_lib/inputs.mjs";
import { cleanLogo, tokenCard } from "../api/_lib/watch.mjs";
import { labelToken } from "../lib/phase-tags/js/phase_tags.mjs";
import { loadStats } from "../lib/phase-tags/js/live.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(root, p), "utf8"));
const MIHAO = "4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump";

function withoutKey(fn) {
  return async () => {
    const saved = process.env.BIRDEYE_API_KEY;
    delete process.env.BIRDEYE_API_KEY;
    try { await fn(); } finally { if (saved) process.env.BIRDEYE_API_KEY = saved; }
  };
}

test("feed inputs: defaults, dollar formats, refusals", () => {
  assert.deepEqual(feedInputs({}), { chain: "solana", minMcap: 100e3, maxMcap: 50e6, minLiquidity: 10e3, hours: 48 });
  assert.deepEqual(feedInputs({ chain: "BASE", min_mcap: "$1.5M", max_mcap: "2,500,000", min_liquidity: "0", hours: "24" }),
    { chain: "base", minMcap: 1.5e6, maxMcap: 2.5e6, minLiquidity: 0, hours: 24 });
  for (const [q, re] of [
    [{ chain: "tron" }, /Unknown chain/], [{ min_mcap: "lots" }, /not a dollar amount/], [{ max_mcap: "-5" }, /not a dollar amount/],
    [{ min_mcap: "50M", max_mcap: "1M" }, /range is empty/], [{ hours: "0" }, /Alert window/], [{ hours: "721" }, /Alert window/], [{ hours: "1.5" }, /Alert window/],
  ]) assert.throws(() => feedInputs(q), re, JSON.stringify(q));
});

test("tag inputs: library rules for addresses, chains, limits, duplicates", () => {
  assert.deepEqual(tagInputs({ tokens: `${MIHAO}, ${MIHAO}` }), { chain: "solana", hours: 48, tokens: [MIHAO] });
  assert.deepEqual(tagInputs({ tokens: "0x940181A94A35A4569E4529A3CDFB74E38FD98631", chain: "base", hours: "12" }).tokens, ["0x940181a94a35a4569e4529a3cdfb74e38fd98631"]);
  for (const [q, re] of [
    [{}, /at least one token/], [{ tokens: "  " }, /at least one token/], [{ tokens: "abc" }, /not a valid Solana/],
    [{ tokens: "<b>" }, /not a valid Solana/], [{ tokens: MIHAO, chain: "base" }, /EVM/], [{ tokens: MIHAO, chain: "tron" }, /Unknown chain/],
    [{ tokens: MIHAO, hours: "abc" }, /Alert window/], [{ tokens: Array(MAX_TOKENS + 1).fill(MIHAO).join(",") }, /Too many tokens/],
  ]) assert.throws(() => tagInputs(q), re, JSON.stringify(q));
});

test("bad input answers 400 before the key is even checked", withoutKey(async () => {
  for (const q of [{ chain: "tron" }, { min_mcap: "x" }, { min_mcap: "9M", max_mcap: "1M" }, { hours: "9999" }]) {
    const r = await call(feed, q);
    assert.equal(r.status, 400, JSON.stringify(q));
    assert.ok(r.body.error.length > 10);
  }
  for (const q of [{}, { tokens: "nope" }, { tokens: MIHAO, chain: "bsc" }]) {
    const r = await call(tag, q);
    assert.equal(r.status, 400, JSON.stringify(q));
  }
}));

test("missing key: both routes answer 503 with a clear message", withoutKey(async () => {
  for (const [handler, q] of [[feed, {}], [tag, { tokens: MIHAO }]]) {
    const r = await call(handler, q);
    assert.equal(r.status, 503);
    assert.match(r.body.error, /BIRDEYE_API_KEY is not set/);
  }
}));

test("only GET and POST are accepted", async () => {
  for (const handler of [feed, tag]) {
    const r = await call(handler, {}, "PUT");
    assert.equal(r.status, 405);
  }
});

test("presets: complete, one per view, and the tag sample is the library's preset", () => {
  const index = readJson("presets/index.json");
  assert.ok(index.presets.includes(index.default));
  const presets = index.presets.map((id) => readJson(`presets/${id}.json`));
  assert.deepEqual(presets.map((p) => p.view).sort(), ["feed", "tag"]);
  for (const p of presets) {
    assert.ok(p.id && p.label && p.inputs, p.id);
    if (p.view === "feed") assert.deepEqual(feedInputs(p.inputs), { chain: "solana", minMcap: 100e3, maxMcap: 50e6, minLiquidity: 10e3, hours: 48 });
    else {
      const lib = readJson(`lib/phase-tags/presets/${p.id}.json`);
      assert.deepEqual(p.inputs.tokens, lib.inputs.tokens);
      assert.equal(p.inputs.chain, lib.inputs.chain);
      assert.equal(p.inputs.hours, lib.inputs.alert_hours);
      assert.equal(tagInputs({ tokens: p.inputs.tokens.map((t) => t.address).join(","), chain: p.inputs.chain }).tokens.length, 3);
    }
  }
});

test("card builder: a library fixture becomes a board card with a 30-day series and windowed alerts", () => {
  const f = readJson("lib/phase-tags/testdata/fixtures/mihao.json");
  const now = f.candles[f.candles.length - 1][0] + 900;
  const L = labelToken({ candles: f.candles, supply: f.supply, startTs: f.start, stats: loadStats(), now, tested: true });
  const all = tokenCard({ address: f.address, symbol: "mihao", logo: "https://gmgn.ai/x.png" }, L, { from: f.start, tested: true, now, hours: 720 });
  const day = tokenCard({ address: f.address, symbol: "mihao" }, L, { from: f.start, tested: true, now, hours: 24 });
  assert.equal(all.card.phase, L.now.phase);
  assert.equal(all.card.series.mc.length, L.hours.length);
  assert.equal(all.card.logo, null);
  assert.ok(all.alerts.length >= day.alerts.length);
  assert.ok(day.alerts.every((a) => a.t - 3600 >= now - 24 * 3600));
  assert.equal(cleanLogo("https://ipfs.io/ipfs/abc"), "https://ipfs.io/ipfs/abc");
  assert.equal(cleanLogo("javascript:alert(1)"), null);
});
