import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  absorbListPage, absorbSolanaPage, buildSnapshot, flapGapHours, emptyRegistry, imageCandidates, summarize, themeOf as themeOfCfg, volumeSinceLaunch, walkSolana,
} from "../api/_lib/narrative.mjs";
import { toConfig } from "../api/_lib/inputs.mjs";

// The engine tests of the original SAFU Watch, run against the SAFU preset's themes with an open
// window (no fixed end), so every case-specific value comes from the preset file.
const preset = JSON.parse(readFileSync(new URL("../presets/safu.json", import.meta.url)));
const cfg = toConfig({ id: "safu", inputs: { ...preset.inputs, end: null }, copy: preset.copy });
const HACK_UNIX = cfg.start;
const BASELINE_UNIX = cfg.baselineStart;
const themeOf = (name, symbol) => themeOfCfg(cfg, name, symbol);

const DAY = 86_400;
const item = (address, created, extra = {}) => ({
  address,
  name: extra.name ?? "Funds Are SAFU",
  symbol: extra.symbol ?? "SAFU",
  logo_uri: null,
  price: 0.001,
  liquidity: extra.liquidity ?? 0,
  market_cap: 1_000,
  volume_24h_usd: extra.v24 ?? 10,
  volume_7d_usd: extra.v7 ?? 10,
  volume_30d_usd: extra.v30 ?? 10,
  last_trade_unix_time: created,
  meme_info: { creation_time: created, platform_name: extra.platform ?? "pump.fun", graduated: Boolean(extra.graduated) },
});

test("themeOf matches each theme by name or ticker, first match wins", () => {
  assert.equal(themeOf("Funds Are Safu", "SAFU"), "safu");
  assert.equal(themeOf("The Lazarus Group", "Lazarus"), "lazarus");
  assert.equal(themeOf("Trader Traitor", "TT"), "tradertraitor");
  assert.equal(themeOf("Kim Jong Un Coin", "KIM"), "north-korea");
  assert.equal(themeOf("朝鲜黑客牛逼", "X"), "north-korea");
  assert.equal(themeOf("Binance Hack", "BH"), "binance-hack");
  assert.equal(themeOf("SAFU Lazarus", "SL"), "safu");
  assert.equal(themeOf("Kimchi", "KIMCHI"), null);
  assert.equal(themeOf(null, null), null);
});

test("volumeSinceLaunch uses the widest window that covers the whole life, else unknown", () => {
  const now = HACK_UNIX + 40 * DAY;
  assert.equal(volumeSinceLaunch({ created: now - 3 * DAY, now, volume7d: 7, volume30d: 30 }), 7);
  assert.equal(volumeSinceLaunch({ created: now - 10 * DAY, now, volume7d: 7, volume30d: 30 }), 30);
  assert.equal(volumeSinceLaunch({ created: now - 31 * DAY, now, volume7d: 7, volume30d: 30 }), null);
});

test("absorbSolanaPage counts launches once across inclusive pages, splits phases and stops at the slice end", () => {
  const state = { cursor: BASELINE_UNIX, boundary: [], launches_before: 0, launches_after: 0 };
  const tokens = {};
  const t = HACK_UNIX;
  const page1 = [item("pre", t - 100), item("noise", t - 50, { name: "Pill", symbol: "PILL" }), item("s1", t + 10)];
  assert.deepEqual(absorbSolanaPage(cfg, state, tokens, page1, t + 60), { added: 3, done: false });
  // min_creation_time is inclusive: the next page repeats the cursor second
  const page2 = [item("s1", t + 10), item("s2", t + 10), item("late", t + 500)];
  assert.deepEqual(absorbSolanaPage(cfg, state, tokens, page2, t + 60, t + 400), { added: 1, done: true });
  assert.equal(state.launches_before, 2);
  assert.equal(state.launches_after, 2);
  assert.deepEqual(Object.keys(tokens).sort(), ["solana:pre", "solana:s1", "solana:s2"]);
  assert.equal(tokens["solana:pre"].phase, "before");
  assert.equal(tokens["solana:s1"].phase, "after");
  assert.equal(state.cursor, t + 10);
  assert.deepEqual(state.boundary, ["s1", "s2"]);
});

test("summarize gives totals, pace against the baseline, theme and chain splits and hourly counts", () => {
  const reg = emptyRegistry(cfg);
  const t = HACK_UNIX;
  const tokens = reg.tokens;
  absorbSolanaPage(cfg, reg.solana, tokens, [
    item("b1", t - DAY, { v7: 5 }),
    item("s1", t + 100, { v7: 1_000, liquidity: 50_000 }),
    item("s2", t + 4000, { name: "Lazarus", symbol: "LAZ", v7: 50 }),
    item("n1", t + 4100, { name: "Pill", symbol: "PILL", v7: 99_999 }),
  ], t + DAY);
  Object.assign(reg.bsc, { cursor: BASELINE_UNIX, boundary: [] });
  absorbListPage(cfg, reg.bsc, tokens, [item("0xE", t + 200, { name: "SAFU", platform: "flap" })], t + DAY, Infinity, { chain: "bsc" });
  reg.tokens["bsc:0xe"].volume_since_launch = 400;
  reg.tokens["bsc:0xe"].peak_mc = 9_000;
  const s = summarize(cfg, reg, t + DAY);
  assert.equal(s.totals.themed_after, 3);
  assert.equal(s.totals.themed_before, 1);
  assert.equal(s.totals.launches_after, 4);
  assert.equal(s.totals.share_of_launches_pct, 75);
  assert.equal(s.totals.first_hour, 2);
  assert.equal(s.totals.per_day_after, 3);
  assert.equal(s.totals.per_day_before, 0.5);
  assert.equal(s.totals.lift, 6);
  assert.equal(s.totals.over_10k, 1);
  assert.equal(s.totals.volume_since_launch, 1_450);
  assert.equal(s.totals.peak.symbol, "SAFU");
  assert.equal(s.totals.peak.chain, "bsc");
  assert.deepEqual(s.themes.find((x) => x.id === "safu"), { id: "safu", label: "SAFU", after: 2, before: 1, per_day_after: 2, per_day_before: 0.5, solana: 1, bsc: 1 });
  assert.deepEqual(s.chains.map((c) => [c.chain, c.themed, c.launches]), [["solana", 2, 3], ["bsc", 1, 1]]);
  assert.deepEqual(s.rows.map((r) => r.address), ["s1", "0xe", "s2"]);
  assert.equal(s.rows[0].seconds_after_start, 100);
  const hackHour = Math.floor((t - BASELINE_UNIX) / 3600);
  assert.equal(s.hourly[hackHour].solana, 1);
  assert.equal(s.hourly[hackHour].bsc, 1);
  assert.equal(s.hourly.reduce((n, h) => n + h.solana + h.bsc, 0), 4);
});

test("imageCandidates re-points IPFS logos to embeddable gateways", () => {
  const cid = "bafkreid3l5qxjzsszf4kab7ltgfl3ppafvcq2fpyjpgkq7rk2mcdwvykre";
  assert.deepEqual(imageCandidates(`https://ipfs.io/ipfs/${cid}`), [`https://ipfs.filebase.io/ipfs/${cid}`, `https://gateway.pinata.cloud/ipfs/${cid}`]);
  assert.deepEqual(imageCandidates("http://cdn.example/x.png", null), ["https://cdn.example/x.png"]);
});

test("walkSolana slices cover the window once: no launch is counted by two slices", async () => {
  // 250 launches, several sharing a second, served the way meme/list pages them
  const launches = Array.from({ length: 250 }, (_, i) => item(`t${i}`, BASELINE_UNIX + Math.floor(i / 3), i % 5 ? { name: "Pill", symbol: "PILL" } : {}));
  const be = { get: async (_p, _c, q) => ({
    items: launches.filter((l) => l.meme_info.creation_time >= q.min_creation_time).slice(0, q.limit),
    has_next: launches.filter((l) => l.meme_info.creation_time >= q.min_creation_time).length > q.limit,
  }) };
  const mid = BASELINE_UNIX + 40;
  const now = () => HACK_UNIX + 60;
  const parts = [];
  for (const [from, to] of [[BASELINE_UNIX, mid], [mid, Infinity]]) {
    const state = { cursor: from, boundary: [], launches_before: 0, launches_after: 0 };
    const tokens = {};
    await walkSolana(cfg, { get: (p, c, q) => be.get(p, c, { limit: 100, ...q }) }, state, tokens, { end: to, now });
    parts.push({ state, tokens });
  }
  const counted = parts.reduce((n, p) => n + p.state.launches_before + p.state.launches_after, 0);
  assert.equal(counted, 250);
  assert.equal(parts[0].state.launches_before, 120); // seconds 0..39 hold launches t0..t119
  const keys = parts.flatMap((p) => Object.keys(p.tokens));
  assert.equal(keys.length, new Set(keys).size);
  assert.equal(keys.length, 50);
});

test("a custom input becomes its own themes, window and chains", async () => {
  const { fromQuery } = await import("../api/_lib/inputs.mjs");
  const now = Math.floor(Date.now() / 1000);
  const c = fromQuery({ keywords: "pepe, Frog King", start: new Date((now - 3600) * 1000).toISOString(), baseline_days: "1", chains: "solana" }, now);
  assert.deepEqual(c.themes.map((t) => t.id), ["pepe", "frog-king"]);
  assert.equal(themeOfCfg(c, "Pepe Classic", "PEPE"), "pepe");
  assert.equal(themeOfCfg(c, "frogking", "FK"), "frog-king");
  assert.equal(themeOfCfg(c, "Doge", "DOGE"), null);
  assert.equal(c.baselineStart, c.start - DAY);
  assert.deepEqual(c.chains, ["solana"]);
  assert.equal(c.end, null);
});

test("no baseline gives no pace ratio instead of a division by zero", () => {
  const c = toConfig({ id: "x", inputs: { themes: [{ id: "k", label: "K", words: ["kimchi"] }], start: HACK_UNIX, baseline_days: 0, chains: ["solana"] } });
  const reg = emptyRegistry(c);
  absorbSolanaPage(c, reg.solana, reg.tokens, [item("k1", HACK_UNIX + 10, { name: "Kimchi", symbol: "KIM" })], HACK_UNIX + 100);
  const s = summarize(c, reg, HACK_UNIX + DAY);
  assert.equal(s.totals.themed_after, 1);
  assert.equal(s.totals.per_day_before, null);
  assert.equal(s.totals.lift, null);
  assert.deepEqual(s.chains.map((x) => x.chain), ["solana"]);
});

test("a fixed end stops the census and the per-day rate at that time", () => {
  const end = HACK_UNIX + DAY;
  const c = toConfig({ id: "x", inputs: { ...preset.inputs, end: new Date(end * 1000).toISOString() } });
  const reg = emptyRegistry(c);
  const r = absorbSolanaPage(c, reg.solana, reg.tokens, [item("a", HACK_UNIX + 10), item("b", end + 10)], end + 100, c.end);
  assert.deepEqual(r, { added: 1, done: true });
  const s = summarize(c, reg, end + 30 * DAY);
  assert.equal(s.totals.hours_since_start, 24);
  assert.equal(s.totals.per_day_after, 1);
});

test("a sliced census stopped by its deadline resumes on the next build without double counting", async () => {
  const { bootstrapSolana } = await import("../api/_lib/narrative.mjs");
  const c = toConfig({ id: "x", inputs: { ...preset.inputs, end: null } });
  const launches = Array.from({ length: 900 }, (_, i) => item(`t${i}`, c.baselineStart + i * 400, i % 7 ? { name: "Pill", symbol: "PILL" } : {}));
  const be = { get: async (_p, _c, q) => {
    await new Promise((r) => setTimeout(r, 15));
    const rest = launches.filter((l) => l.meme_info.creation_time >= q.min_creation_time);
    return { items: rest.slice(0, 100), has_next: rest.length > 100 };
  } };
  const now = () => c.baselineStart + 900 * 400;
  const reg = emptyRegistry(c);
  await bootstrapSolana(c, be, reg, { slices: 4, now, deadline: Date.now() + 20 });
  assert.ok(reg.solana.slices, "slices are kept while unfinished");
  const partial = reg.solana.slices.reduce((n, s) => n + s.launches_before + s.launches_after, 0);
  assert.ok(partial < 900, "first build stopped early");
  const r = await bootstrapSolana(c, be, reg, { slices: 4, now });
  assert.equal(reg.solana.slices, undefined, "slices merge once every slice is done");
  assert.equal(reg.solana.launches_before + reg.solana.launches_after, 900);
  assert.equal(Object.keys(reg.tokens).length, Math.ceil(900 / 7));
  assert.equal(r.caughtUp, true);
});

test("a census at its call cap answers from what it counted, without calling Birdeye", async () => {
  const { buildSnapshot, callsSpent } = await import("../api/_lib/narrative.mjs");
  const { fromQuery } = await import("../api/_lib/inputs.mjs");
  const cfg = fromQuery({ keywords: "capped", start: new Date(Date.now() - 3600_000).toISOString(), baseline_days: "0", chains: "solana" });
  const r = await buildSnapshot({ cfg, key: "no-key-needed", maxCalls: 0 });
  assert.equal(r.meta.capped, true);
  assert.equal(r.meta.birdeye_calls, 0);
  assert.equal(r.meta.call_cap, 0);
  assert.equal(callsSpent(cfg), 0);
  assert.equal(r.totals.themed_after, 0);
});

test("a BNB Chain page counts every launch and leaves market numbers to the BNB Chain refresh", () => {
  const t = HACK_UNIX;
  const reg = emptyRegistry(cfg);
  const state = { cursor: BASELINE_UNIX, boundary: [], launches_before: 0, launches_after: 0 };
  const seen = [];
  const bnb = (address, created, source, name) => ({ address, name, symbol: name, liquidity: 5, meme_info: { creation_time: created, source, graduated: false } });
  const items = [bnb("0xAAAAaaaa", t - 5, "flap", "Safu"), bnb("0xBB", t + 5, "four.meme", "Lazarus"), bnb("0xCC", t + 6, "flap", "Doge")];
  assert.deepEqual(absorbListPage(cfg, state, reg.tokens, items, t + 60, Infinity, { chain: "bsc", onLaunch: (i, c) => seen.push([i.meme_info.source, c - t]) }), { added: 3, done: false });
  assert.deepEqual([state.launches_before, state.launches_after], [1, 2]);
  assert.deepEqual(seen, [["flap", -5], ["four.meme", 5], ["flap", 6]]);
  assert.deepEqual(Object.keys(reg.tokens), ["bsc:0xaaaaaaaa", "bsc:0xbb"]);
  assert.equal(reg.tokens["bsc:0xbb"].platform, "four.meme");
  assert.equal(reg.tokens["bsc:0xbb"].read_at, null);
});

test("hours with four.meme launches but almost no Flap ones are reported as gaps", () => {
  assert.equal(flapGapHours({ 1: [200, 60], 2: [0, 40], 3: [1, 30], 4: [0, 3] }), 2);
  assert.equal(flapGapHours(undefined), 0);
});

const bnbOnly = () => toConfig({ id: "bnb-only", inputs: { ...preset.inputs, end: null, chains: ["bsc"] }, copy: preset.copy });
async function failWith(status, body) {
  const only = bnbOnly();
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify(body), { status });
  try { return await buildSnapshot({ cfg: only, key: "placeholder", slices: 2, scanBudgetMs: 200, seed: emptyRegistry(only) }); } finally { globalThis.fetch = real; }
}
test("BNB Chain only: a refused list is an error, not a count of 0", async () => {
  await assert.rejects(failWith(403, { success: false }), /rejected the API key/);
});
test("BNB Chain only: a rate limit is a pause that names the chain, so the next poll carries on", async () => {
  const s = await failWith(429, {});
  assert.equal(s.meta.caught_up, false);
  assert.match(s.meta.chain_errors.bsc, /rate limit/);
  assert.equal(s.chains[0].launches, 0);
});
