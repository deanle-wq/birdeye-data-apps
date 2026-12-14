// One smoke test per preset (all six cards), refusals, and the calculations on fixed samples. Live checks need BIRDEYE_API_KEY.
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import flow from "../api/flow.mjs";
import overview from "../api/overview.mjs";
import trade from "../api/trade.mjs";
import batch from "../api/batch.mjs";
import tags from "../api/tags.mjs";
import smartList from "../api/smart-list.mjs";
import token from "../api/token.mjs";
import { isAllowedPath } from "../api/_lib/birdeye.mjs";
import { smartListCard, tagsCard, moneyFlowCard } from "../api/_lib/flow.mjs";
import { call, hasKey } from "./helpers.mjs";

const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };
const dir = new URL("../presets/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("index.json", dir)));
const presets = index.presets.map((id) => JSON.parse(readFileSync(new URL(`${id}.json`, dir))));

test("preset files are complete", () => {
  assert.ok(index.presets.includes(index.default));
  for (const p of presets) {
    assert.ok(p.inputs.address && p.inputs.tokens?.length && p.inputs.chain, p.id);
  }
});

for (const p of presets) {
  test(`preset ${p.id}: all six cards answer`, live, async () => {
    const i = p.inputs;
    const base = { address: i.address, chain: i.chain };
    const results = {
      flow: await call(flow, { ...base, frames: i.frames.join(",") }),
      overview: await call(overview, { ...base, frames: i.overview_frames.join(",") }),
      trade: await call(trade, { ...base, window: i.window }),
      batch: await call(batch, { tokens: i.tokens.join(","), chain: i.chain, window: i.window }),
      tags: await call(tags, { ...base, tags: i.tags.join(","), hours: String(i.hours) }),
      "smart-list": await call(smartList, { ...base, interval: i.interval, sort: i.sort, style: i.style }),
    };
    for (const [id, r] of Object.entries(results)) assert.equal(r.status, 200, `${id}: ${r.body?.error}`);
    assert.deepEqual(Object.keys(results.flow.body.moneyFlow), ["all", "smart_money", "kol", "whales"]);
    assert.ok(results.batch.body.board.length + results.batch.body.skipped.length === i.tokens.length);
    assert.ok(results.tags.body.supported === false || Array.isArray(results.tags.body.series.smart_trader));
    assert.ok(results["smart-list"].body.list.length > 0, "smart money list rows");
  });
}

test("bad input is refused before any API call", async () => {
  const good = "9cRCn9rGT8V2imeM2BaKs13yhMEais3ruM3rPvTGpump";
  const cases = [
    [flow, {}],
    [flow, { address: "0x1111111111111111111111111111111111111111" }],
    [flow, { address: good, chain: "base" }],
    [flow, { address: good, frames: "3d" }],
    [trade, { address: good, window: "7d" }],
    [batch, { tokens: [..."123456789ABCDEFGHJKLM"].map((ch) => `${good.slice(0, -1)}${ch}`).join(",") }], // 21 tokens
    [tags, { address: good, tags: "smart_money" }],
    [tags, { address: good, tags: "insider" }],
    [tags, { address: good, hours: "72" }],
    [smartList, { interval: "2d" }],
    [smartList, { sort: "price" }],
    [smartList, { address: "<script>" }],
  ];
  for (const [handler, query] of cases) {
    const r = await call(handler, query);
    assert.equal(r.status, 400, JSON.stringify(query));
    assert.ok(r.body.error.length > 10);
  }
});

test("?address= and ?token= both name the token", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  try {
    for (const q of [{ address: "9cRCn9rGT8V2imeM2BaKs13yhMEais3ruM3rPvTGpump" }, { token: "9cRCn9rGT8V2imeM2BaKs13yhMEais3ruM3rPvTGpump" }]) {
      const r = await call(tags, q);
      assert.equal(r.status, 503, "valid input reaches the key check");
      assert.match(r.body.error, /BIRDEYE_API_KEY/);
    }
  } finally {
    if (saved) process.env.BIRDEYE_API_KEY = saved;
  }
});

test("the key only reaches the six cards' endpoints", () => {
  assert.ok(isAllowedPath("GET", "/token/v1/wallet-tags-tracker"));
  assert.ok(isAllowedPath("GET", "/smart-money/v1/token/list"));
  assert.ok(!isAllowedPath("GET", "/token/v1/wallet-tags-tracker/details"));
  assert.ok(!isAllowedPath("GET", "/defi/v3/token/../../wallet/v2/pnl"));
  assert.ok(!isAllowedPath("POST", "/smart-money/v1/token/list"));
});

test("tracker buckets become per-tag totals; tags are not summed", () => {
  const groups = { tags: {
    smart_trader: [{ unix_time: 200, volume_buy_usd: 600, volume_sell_usd: 0, wallet_buy_count: 1 }, { unix_time: 100, volume_buy_usd: 0, volume_sell_usd: 250 }, { unix_time: 5, volume_buy_usd: 99 }],
    kol: [],
  } };
  const card = tagsCard(groups, ["smart_trader", "kol"], 50, 300);
  assert.deepEqual(card.series.smart_trader.map((b) => b.t), [100, 200], "sorted, outside the window dropped");
  assert.deepEqual(card.totals.smart_trader, { buy: 600, sell: 250, net: 350, buckets: 2 });
  assert.deepEqual(card.totals.kol, { buy: 0, sell: 0, net: 0, buckets: 0 });
});

test("smart money list rows fold to one per token and rank the input", () => {
  const rows = [
    { token: "A", symbol: "AAA", net_flow: 10, smart_traders_no: 5, trader_style: "risk_averse" },
    { token: "A", symbol: "AAA", net_flow: 10, smart_traders_no: 4, trader_style: "risk_balancers" },
    { token: "B", symbol: "BBB", net_flow: 2, smart_traders_no: 36, trader_style: "trenchers" },
  ];
  const card = smartListCard(rows, "B");
  assert.equal(card.list.length, 2);
  assert.deepEqual(card.list[0].styles, ["risk_averse", "risk_balancers"]);
  assert.equal(card.rank, 2);
  assert.equal(smartListCard(rows, "C").rank, null);
});

test("money-flow rows fill every cohort and frame", () => {
  const card = moneyFlowCard([{ tag: "smart_money", frame: "24h", total_value_buy: 5, total_value_sell: 2 }], ["smart_money", "kol"], ["1h", "24h"]);
  assert.equal(card.moneyFlow.smart_money["24h"].net, 3);
  assert.equal(card.moneyFlow.kol["1h"].net, 0);
});

test("overview keeps the frame list apart from the per-frame numbers", async () => {
  const { overviewCard } = await import("../api/_lib/flow.mjs");
  const card = overviewCard({ price: 1, priceChange1hPercent: 2, v1hUSD: 300, moneyFlow: [{ tag: "kol", frame: "1h", totalValueBuy: 5, totalValueSell: 1 }] }, ["1h"]);
  assert.equal(card.frames, undefined, "no `frames` key to overwrite the route's frame list");
  assert.deepEqual(card.byFrame["1h"], { priceChange: 2, volume: 300 });
  assert.equal(card.moneyFlow.kol["1h"].net, 4);
});

test("a link cannot skip the shared cache: refresh=1 on a GET is cached, only a POST (Reload) is not", async () => {
  const { cacheHeader } = await import("../api/_lib/http.mjs");
  assert.match(cacheHeader({ method: "GET", query: { refresh: "1" } }), /s-maxage=60/);
  assert.equal(cacheHeader({ method: "POST", query: {} }), "no-store");
  const r = await call(token, { address: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN" }, { method: "POST" });
  assert.equal(r.status, 405, "the identity route stays GET only");
});
