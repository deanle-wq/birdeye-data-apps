// Live: one smoke test per preset through its route, skipped without BIRDEYE_API_KEY.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { call, hasKey } from "./helpers.mjs";
import feed from "../api/feed.mjs";
import tag from "../api/tag.mjs";
import { CODES } from "../lib/phase-tags/js/phase_tags.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(root, p), "utf8"));
const live = { skip: !hasKey && "BIRDEYE_API_KEY not set", timeout: 180_000 };
const RISKS = ["high", "watch", "info"];

function checkCard(t) {
  assert.ok(CODES.includes(t.phase), `${t.address}: phase ${t.phase}`);
  assert.ok(Number.isInteger(t.wave) && t.wave >= 0, `${t.address}: wave`);
  assert.ok(t.reason.length > 10, `${t.address}: reason`);
  assert.ok(RISKS.includes(t.priority), `${t.address}: risk`);
  assert.equal(Boolean(t.odds), t.tested, `${t.address}: odds only up to 90 days old`);
  assert.ok(t.series.mc.length >= 3 && t.series.mc.length === t.series.ph.length, `${t.address}: series`);
}

for (const id of readJson("presets/index.json").presets) {
  const preset = readJson(`presets/${id}.json`);
  test(`preset ${id} (${preset.view}): every section has data`, live, async () => {
    const i = preset.inputs;
    const r = preset.view === "feed"
      ? await call(feed, { chain: i.chain, min_mcap: String(i.min_mcap), max_mcap: String(i.max_mcap), min_liquidity: String(i.min_liquidity), hours: String(i.hours) })
      : await call(tag, { tokens: i.tokens.map((t) => t.address).join(","), chain: i.chain, hours: String(i.hours) });
    assert.equal(r.status, 200, r.body?.error);
    const d = r.body;
    assert.equal(d.view, preset.view);
    assert.ok(d.phases && d.codes.length === CODES.length && d.stats.sample.tokens > 0, "phases, codes, stats");
    assert.ok(d.tokens.length > 0, "tokens");
    d.tokens.forEach(checkCard);
    for (const a of d.alerts) {
      assert.ok(CODES.includes(a.from) && CODES.includes(a.to) && a.from !== a.to, "alert phases");
      assert.ok(a.t - 3600 >= d.meta.built_at - i.hours * 3600, "alert inside the window");
    }
    if (preset.view === "feed") {
      assert.ok(d.meta.trending > 0, "trending lists read");
      for (const t of d.tokens) assert.ok(t.mc > 0 && Object.keys(t.ranks).length > 0, `${t.symbol}: market cap and rank`);
    } else {
      for (const t of d.tokens) assert.ok(t.symbol && t.name, `${t.address}: symbol and name`);
      assert.equal(d.tokens.length + d.failed.length, i.tokens.length, "every token tagged or explained");
    }
  });
}
