// Engine tests with no API calls: launchpad assignment, credible volume, the meme-list counting and
// listing, and a whole build against a fake Birdeye API (ported from the original's Python tests).
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Lineup, b58, decodePoolConfig } from "../api/_lib/attribution.mjs";
import { MemeList, countWindow, enumerateBy } from "../api/_lib/memelist.mjs";
import { DAY, clearCaches, createBuild, volumeCheck } from "../api/_lib/radar.mjs";

const profile = JSON.parse(readFileSync(new URL("../presets/chains/solana.json", import.meta.url)));
const JUP = "E8QjCz3aX31Qk6ieEYzfVsfqmT3dbTaTEABwUUgZVGWL";
const WHALE = "ANvsEBu7b3ehFnGbTkL8gDaaXs2MdyXtg7HRNUAEg3Ur";
const DBC = "meteora_dynamic_bonding_curve";

const token = (address, source, name = "", config = null, pid = "") => ({ address, meme_info: { source, platform_name: name, platform_id: pid, pool: { config } } });

// ---------- assignment ----------
const configs = new Map([["CFG_JUP", { fee_claimer: JUP }], ["CFG_WHALE", { fee_claimer: WHALE }]]);
const ctx = new Lineup(profile, { otc: new Set(["OTC1"]), sapling: new Set(["SAP1"]), hooked: new Set(["HOOK1"]) }, configs);

test("registries win over rails", () => {
  assert.equal(ctx.assign(token("OTC1", DBC, "meteora dbc", "CFG_JUP")), "otc");
  assert.equal(ctx.assign(token("OTC1", "pump_dot_fun", "pump.fun")), "otc");
  assert.equal(ctx.assign(token("SAP1", "pump_dot_fun", "pump.fun")), "sapling");
  assert.equal(ctx.assign(token("HOOK1", DBC, "meteora dbc")), "hooked");
});

test("pump.fun modes fold into pump.fun", () => {
  for (const name of ["pump.fun", "mayhem", ""]) assert.equal(ctx.assign(token("X", "pump_dot_fun", name)), "pump.fun");
});

test("Meteora DBC by label, then by fee claimer", () => {
  assert.equal(ctx.assign(token("A", DBC, "bags.fm")), "bags");
  assert.equal(ctx.assign(token("B", DBC, "meteora dbc", "CFG_JUP")), "jupiter studio");
  assert.equal(ctx.assign(token("C", DBC, "meteora dbc", "CFG_WHALE")), "other");
  assert.equal(ctx.member(token("C", DBC, "meteora dbc", "CFG_WHALE")), "Whale Tail");
  assert.equal(ctx.assign(token("D", DBC, "meteora dbc", "UNKNOWN")), "meteora dbc");
});

test("LaunchLab front-ends and Moonshot", () => {
  const expected = { stonkfun: "stonkfun", "letsbonk.fun": "bonk.fun", float: "float", raydium: "launchlab", bloomlaunch: "other" };
  for (const [name, row] of Object.entries(expected)) assert.equal(ctx.assign(token("L", "raydium_launchlab", name)), row);
  const unnamed = token("L", "raydium_launchlab", "My Launch Platform", null, "CB6mNV9YCHxxxxabcd");
  assert.equal(ctx.assign(unnamed), "other");
  assert.equal(ctx.member(unnamed), "LaunchLab CB6m…abcd");
  assert.equal(ctx.assign(token("M", "moonshot")), "other");
  assert.equal(ctx.member(token("M", "moonshot")), "Moonshot");
});

test("pool config decoding reads the fee claimer at offset 40", () => {
  const raw = Buffer.alloc(104);
  raw.set(Buffer.from(Array.from({ length: 32 }, (_, i) => i + 1)), 40);
  const decoded = decodePoolConfig(raw.toString("base64"));
  assert.equal(decoded.fee_claimer, b58(raw.subarray(40, 72)));
  assert.equal(b58(Buffer.from([0, 0, 1])), "112");
});

// ---------- credible volume ----------
test("credible volume rules", () => {
  assert.equal(volumeCheck({ volume_24h_usd: 2_000_000, trade_24h_count: 30_000, holder: 4_000 }, "24h"), null);
  assert.equal(volumeCheck({ volume_24h_usd: 1e9, trade_24h_count: 10, holder: 9e5 }, "24h"), "implausible_trade_size");
  assert.equal(volumeCheck({ volume_24h_usd: 1e5, trade_24h_count: 0, holder: 900 }, "24h"), "implausible_trade_size");
  assert.equal(volumeCheck({ volume_24h_usd: 1e5, trade_24h_count: 1000, holder: 20 }, "24h"), "few_holders");
  assert.equal(volumeCheck({ volume_24h_usd: 3e7, trade_24h_count: 10_000, holder: 100 }, "24h"), "volume_per_holder");
  assert.equal(volumeCheck({ volume_30d_usd: 5e7, trade_30d_count: 20_000, holder: 100 }, "30d"), null);
  assert.equal(volumeCheck({ volume_7d_usd: 5e7, trade_7d_count: 20_000, holder: 100 }, "7d"), "volume_per_holder");
});

// ---------- listing and counting past the 10,000-row offset cap ----------
class FakePager {
  constructor(times, field = "creation_time") { this.times = [...times].sort((a, b) => a - b); this.field = field; this.calls = 0; }
  async page(params, offset) {
    this.calls += 1;
    assert.ok(offset + 100 <= 10_000, "offset cap exceeded");
    const lo = params[`min_${this.field}`], hi = params[`max_${this.field}`];
    const rows = this.times.filter((t) => lo <= t && t <= hi);
    return [rows.slice(offset, offset + 100).map((t) => ({ address: `T${t}`, meme_info: { [this.field]: t } })), offset + 100 < rows.length];
  }
}

test("enumerateBy lists a small window", async () => {
  const rows = await enumerateBy(new FakePager(Array.from({ length: 250 }, (_, i) => 1000 + i)), {}, "creation_time", 1000, 2000);
  assert.equal(rows.length, 250);
});

test("enumerateBy splits a window above the cap", async () => {
  const times = Array.from({ length: 28_800 }, (_, i) => i * 3);
  const rows = await enumerateBy(new FakePager(times), {}, "creation_time", 0, DAY);
  assert.equal(rows.length, times.length);
  assert.equal(new Set(rows.map((r) => r.address)).size, times.length);
});

test("enumerateBy falls back to halves on a skewed window", async () => {
  const times = [...Array.from({ length: 100 }, (_, i) => i), ...Array.from({ length: 12_000 }, (_, i) => 80_000 + i)];
  const rows = await enumerateBy(new FakePager(times, "graduated_time"), {}, "graduated_time", 0, 100_000);
  assert.equal(rows.length, times.length);
});

test("countWindow counts a 28,800-token day exactly in a few calls", async () => {
  const pager = new FakePager(Array.from({ length: 28_800 }, (_, i) => i * 3));
  assert.equal(await countWindow(pager, {}, 0, DAY), 28_800);
  assert.ok(pager.calls < 60, `${pager.calls} calls`);
});

// ---------- a whole build against a fake Birdeye API ----------
const SOURCES = { pump_dot_fun: ["pump.fun", "mayhem"], [DBC]: ["meteora dbc", "bags.fm"], raydium_launchlab: ["stonkfun", "letsbonk.fun", "bloomlaunch"], moonshot: [""] };

function fakeApi(now) {
  const items = [];
  for (const [source, names] of Object.entries(SOURCES)) {
    for (let k = 0; k < 400; k++) {
      const created = now - 40 * DAY + k * 8000;
      const grad = k % 7 === 0;
      items.push({
        address: `${source.slice(0, 4)}${k}`, symbol: `T${k}`, name: `Token ${k}`, logo_uri: k === 1 ? "https://gmgn.ai/x.png" : null,
        market_cap: 50_000 + k * 900, liquidity: 20_000 + k * 50, holder: 30 + k, price_change_24h_percent: 1.5, unique_wallet_24h: 120,
        volume_1h_usd: 1_000 * k, volume_24h_usd: 20_000 * k, volume_7d_usd: 90_000 * k, volume_30d_usd: 300_000 * k,
        trade_1h_count: 10 * k, trade_24h_count: 200 * k + 1, trade_7d_count: 900 * k + 1, trade_30d_count: 3_000 * k + 1,
        meme_info: { source, platform_name: names[k % names.length], platform_id: `PID${k % 3}xxxxxxxx`, creation_time: created,
          graduated: grad, graduated_time: grad ? created + 3600 : null, progress_percent: grad ? 100 : 40, creator: "C", pool: { config: `CFG${k % 5}` } },
      });
    }
  }
  const calls = {};
  let count = 0;
  const meme = (p) => {
    const info = (i, f) => i.meme_info[f];
    let rows = items.filter((i) => i.meme_info.source === p.source);
    for (const f of ["creation_time", "graduated_time"]) {
      if (`min_${f}` in p) rows = rows.filter((i) => info(i, f) != null && p[`min_${f}`] <= info(i, f) && info(i, f) <= p[`max_${f}`]);
    }
    if (p.graduated === "true") rows = rows.filter((i) => info(i, "graduated"));
    if ("min_trade_24h_count" in p) rows = rows.filter((i) => i.trade_24h_count >= p.min_trade_24h_count);
    if ("min_volume_30d_usd" in p) rows = rows.filter((i) => i.volume_30d_usd >= p.min_volume_30d_usd);
    const key = p.sort_by;
    const val = (i) => ((key === "creation_time" || key === "graduated_time" ? info(i, key) : i[key]) || 0);
    rows.sort((a, b) => (p.sort_type === "desc" ? val(b) - val(a) : val(a) - val(b)));
    return { items: rows.slice(p.offset, p.offset + p.limit), has_next: p.offset + p.limit < rows.length };
  };
  return {
    calls,
    items,
    client: {
      async get(path, { params }) {
        calls[path] = (calls[path] || 0) + 1;
        count += 1;
        if (path === "/defi/v3/token/meme/list") return meme(params);
        if (path === "/defi/v3/ohlcv") return { items: Array.from({ length: 30 }, (_, d) => ({ unix_time: params.time_from + d * DAY, v_usd: 1000 })) };
        if (path === "/market/v1/blockchain-metrics") {
          const t = params.time - (params.time % DAY);
          return { items: Array.from({ length: 10 }, (_, d) => ({ unix_time: t - d * DAY, volume_usd: 1e9, trade_count: 4e7, active_trading_tokens: 1e5, stable_coin_market_cap: 1.5e10 })) };
        }
        throw new Error(`unexpected ${path}`);
      },
      async post(path, { body }) {
        calls[path] = (calls[path] || 0) + 1;
        count += 1;
        return Object.fromEntries(body.addresses.map((a) => [a, null]));
      },
      calls: () => count,
      cu: () => count * 30,
    },
  };
}

const fakeRegistries = (otcCoins = [], saplingCoins = []) => ({
  otcPage: async () => ({ coins: otcCoins, total: otcCoins.length }),
  sapling: async () => saplingCoins,
  hooked: async () => [{ mint: "HOOKX", t: Math.floor(Date.now() / 1000) - 3 * DAY, status: "graduated" }],
});

async function build(cfgDays, { budgetMs = 60_000, registries, until } = {}) {
  clearCaches();
  const now = Math.floor(Date.now() / 1000);
  const today0 = now - (now % DAY);
  const fake = fakeApi(now);
  const cfg = { chain: "solana", profile, from: today0 - cfgDays.days * DAY, to: until ?? today0 - DAY, key: "test" };
  const b = createBuild(cfg, fake.client, { now, registries: registries || fakeRegistries(), registryEnv: "" });
  let status;
  for (let i = 0; i < 5000; i++) {
    status = await b.step(budgetMs);
    if (status.status !== "building") break;
  }
  return { status, fake, today0, now };
}

test("a 30-day build runs end to end and fills every row", async () => {
  const t0 = Math.floor(Date.now() / 1000);
  const { status, fake, today0 } = await build({ days: 30 }, {
    registries: fakeRegistries(
      [{ mint: "pump5", t: t0 - 2 * DAY }, { mint: `${DBC.slice(0, 4)}380`, t: t0 - 2 * DAY }],
      [{ mint: "SAPX", t: t0 - 3 * DAY }],
    ),
  });
  assert.equal(status.status, "ready", status.error?.stack);
  const snap = status.payload;
  assert.equal(snap.meta.days.length, 30);
  assert.equal(snap.meta.days.at(-1), today0 - DAY);
  assert.equal(snap.meta.range.includesToday, true);
  assert.deepEqual(new Set(snap.rows.map((r) => r.id)), new Set(profile.rows.map((r) => r.id)));
  const pump = snap.rows.find((r) => r.id === "pump.fun");
  assert.equal(pump.daily.launches.length, 30);
  assert.ok(pump.daily.launches.reduce((a, b) => a + b) > 0);
  assert.ok(pump.daily.grads.reduce((a, b) => a + b) > 0);
  assert.ok(pump.windows["24h"].volume > 0);
  assert.ok(pump.daily.volume.reduce((a, b) => a + b) > 0);
  assert.ok("few_holders" in pump.excluded["24h"]); // fake tokens with holder = 30 + k < 50
  const other = snap.rows.find((r) => r.id === "other");
  assert.ok(other.members.some((m) => m.name === "bloomlaunch"));
  assert.ok(other.members.some((m) => m.name === "Moonshot"));
  assert.equal(snap.chain.days.length, 90);
  assert.ok(fake.calls["/defi/v3/ohlcv"] > 0);
  // registry rows: OTC and Sapling launches come from their lists, Hooked reports its own totals
  const otc = snap.rows.find((r) => r.id === "otc");
  assert.equal(otc.daily.launches.reduce((a, b) => a + b), 2);
  assert.equal(snap.rows.find((r) => r.id === "sapling").daily.launches.reduce((a, b) => a + b), 1);
  assert.deepEqual(snap.rows.find((r) => r.id === "hooked").reported, { tokensAllTime: 1, graduatedAllTime: 1 });
  assert.equal(snap.rows.find((r) => r.id === "hooked").windows, null);
  // a logo on a secondary provider's CDN is never passed to the page
  assert.ok(!JSON.stringify(snap).includes("gmgn"));
});

test("a range that ends before yesterday has no today and follows its own last week", async () => {
  const now = Math.floor(Date.now() / 1000);
  const today0 = now - (now % DAY);
  const { status } = await build({ days: 20 }, { until: today0 - 6 * DAY });
  assert.equal(status.status, "ready", status.error?.stack);
  const snap = status.payload;
  assert.equal(snap.meta.days.length, 15);
  assert.equal(snap.meta.range.includesToday, false);
  assert.equal(snap.meta.range.cohortDays, 7);
  for (const r of snap.rows) assert.deepEqual(r.today, { launches: 0, grads: 0 }, r.id);
});

test("a build resumes across many short steps and ends with the same counts", async () => {
  const one = (await build({ days: 5 })).status.payload;
  const many = (await build({ days: 5 }, { budgetMs: 2 })).status.payload;
  for (const r of one.rows) {
    const m = many.rows.find((x) => x.id === r.id);
    assert.deepEqual(m.daily.launches, r.daily.launches, r.id);
    assert.deepEqual(m.daily.grads, r.daily.grads, r.id);
    assert.deepEqual(m.cohort, r.cohort, r.id);
    assert.deepEqual(m.windows, r.windows, r.id);
  }
});

test("an unavailable coin list hides its row and leaves its coins in the rail's row", async () => {
  const { status } = await build({ days: 3 }, {
    registries: { otcPage: async () => { throw new Error("down"); }, sapling: async () => [], hooked: async () => [] },
  });
  assert.equal(status.status, "ready", status.error?.stack);
  assert.equal(status.payload.meta.providers.otc, "unavailable");
  assert.ok(!status.payload.rows.some((r) => r.id === "otc"));
});
