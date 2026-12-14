// Offline: a URL alone cannot start a feed build or a large tag run, filters are bucketed,
// the tag cap is 10, and a POST build counts against the hourly heavy limit. No Birdeye call is made:
// every request here is answered before one (a placeholder key only gets past the missing-key check).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { call } from "./helpers.mjs";
import feed from "../api/feed.mjs";
import tag from "../api/tag.mjs";
import { guard } from "../api/_lib/guard.mjs";
import { MAX_TOKENS, PRESET_FEED_KEY, TAG_FRESH_PER_GET, bucketUsd, cacheKey, feedInputs, tagInputs } from "../api/_lib/inputs.mjs";

const preset = JSON.parse(fs.readFileSync(new URL("../presets/trending-default.json", import.meta.url), "utf8"));
const SOL = ["4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump", "8s11PkgQt4ZzdZ7oo84hK5t9HG1EvdgAjcg4W7Lpump",
  "npz2FhoufQ7pKqhGpaipYWacrAkidyW2yDpVWSvpump", "So11111111111111111111111111111111111111112"];

function withPlaceholderKey(fn) {
  return async () => {
    const saved = process.env.BIRDEYE_API_KEY;
    process.env.BIRDEYE_API_KEY = "placeholder-not-a-key";
    try { await fn(); } finally { if (saved === undefined) delete process.env.BIRDEYE_API_KEY; else process.env.BIRDEYE_API_KEY = saved; }
  };
}

test("filters keep 2 significant figures: a 1-dollar change is the same feed", () => {
  assert.equal(bucketUsd(100001), 100000);
  assert.equal(bucketUsd(123456), 120000);
  assert.equal(bucketUsd(1.5e6), 1.5e6);
  assert.equal(bucketUsd(0), 0);
  assert.equal(cacheKey(feedInputs({ min_mcap: "100001" })), cacheKey(feedInputs({ min_mcap: "100K" })));
  assert.equal(cacheKey(feedInputs({ hours: "12" })), cacheKey(feedInputs({ hours: "48" })), "the alert window reuses the build");
  assert.equal(cacheKey(feedInputs(preset.inputs)), PRESET_FEED_KEY, "the default preset is the feed a GET may build");
});

test(`tag runs take at most ${MAX_TOKENS} tokens`, () => {
  const many = Array.from({ length: MAX_TOKENS + 1 }, (_, i) => `${"1".repeat(31)}${"ABCDEFGHJK"[i % 10]}${i}`);
  assert.throws(() => tagInputs({ tokens: many.join(",") }), /Too many tokens/);
  assert.equal(tagInputs({ tokens: SOL.slice(0, 3).join(",") }).tokens.length, 3);
});

test("GET of a custom feed range answers build_required without a build", withPlaceholderKey(async () => {
  const r = await call(feed, { min_mcap: "300K", max_mcap: "20M", min_liquidity: "20K" });
  assert.equal(r.status, 200, r.body?.error);
  assert.equal(r.body.build_required, true);
  assert.equal(r.body.inputs.min_mcap, 300e3);
  assert.equal(r.body.limits.trending_limit, 50);
}));

test(`GET with more than ${TAG_FRESH_PER_GET} untagged tokens answers build_required without a call`, withPlaceholderKey(async () => {
  const r = await call(tag, { tokens: SOL.join(",") });
  assert.equal(r.status, 200, r.body?.error);
  assert.equal(r.body.build_required, true);
  assert.equal(r.body.uncached, 4);
}));

test("a POST build counts against the hourly heavy limit", withPlaceholderKey(async () => {
  const headers = { "x-forwarded-for": "203.0.113.77" };
  const sink = { setHeader() {}, status() { return sink; }, json() { return sink; } };
  for (let i = 0; i < 6; i += 1) assert.equal(await guard({ headers }, sink, { heavy: true }), true);
  const feedJob = await call(feed, { min_mcap: "400K" }, "POST", headers);
  assert.equal(feedJob.status, 429);
  assert.match(feedJob.body.error, /an hour per visitor/);
  const tagJob = await call(tag, { tokens: SOL.join(",") }, "POST", headers);
  assert.equal(tagJob.status, 429);
}));
