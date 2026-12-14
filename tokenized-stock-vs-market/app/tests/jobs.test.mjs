// Bug-fix checks (2026-12-07): a URL alone cannot start the timeline lookups, compare repeats are cheap,
// and a preset's title and note follow the input token. Live checks need BIRDEYE_API_KEY.
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import compare from "../api/compare.mjs";
import timeline from "../api/timeline.mjs";
import { LOOKUPS_PER_GET, LOOKUPS_PER_JOB } from "../api/_lib/timeline.mjs";
import { call, hasKey } from "./helpers.mjs";

const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };
const preset = JSON.parse(readFileSync(new URL("../presets/nvda-weekend.json", import.meta.url)));
const OTHER = "0x1111111111111111111111111111111111111111";

test("timeline: only GET and POST", async () => {
  const r = await call(timeline, { chain: "robinhood" }, { method: "PUT" });
  assert.equal(r.status, 405);
});

test("timeline: a GET looks up at most the input token; a POST dates at most LOOKUPS_PER_JOB", live, async () => {
  const get = await call(timeline, { chain: "robinhood", token: preset.inputs.token });
  assert.equal(get.status, 200, get.body?.error);
  assert.ok(get.body.lookups <= LOOKUPS_PER_GET, `GET made ${get.body.lookups} lookups`);
  assert.equal(get.body.lookups_per_job, LOOKUPS_PER_JOB);
  if (!get.body.pending) return; // everything already dated on this instance
  const post = await call(timeline, { chain: "robinhood", token: preset.inputs.token }, { method: "POST" });
  assert.equal(post.status, 200, post.body?.error);
  assert.ok(post.body.lookups > 0 && post.body.lookups <= LOOKUPS_PER_JOB, `POST made ${post.body.lookups} lookups`);
  assert.ok(post.body.pending < get.body.pending, "fewer undated tokens after the job");
  assert.equal(post.headers["cache-control"], "no-store");
});

test("compare: a window that differs by seconds, or ?refresh=1 on a past window, is answered from memory", live, async () => {
  const first = await call(compare, preset.inputs);
  assert.equal(first.status, 200, first.body?.error);
  const seconds = await call(compare, { ...preset.inputs, from: "2026-11-06T09:00:37Z" });
  assert.equal(seconds.body.captured_at, first.body.captured_at, "same minute, same read");
  assert.equal(seconds.body.window.from, first.body.window.from);
  const refresh = await call(compare, { ...preset.inputs, refresh: "1" });
  assert.equal(refresh.body.captured_at, first.body.captured_at, "a past window does not change on refresh");
});

// the browser's inputs.js, run without a browser
function browserInputs() {
  const context = vm.createContext({ URLSearchParams, window: { location: { search: "" } } });
  vm.runInContext(`${readFileSync(new URL("../inputs.js", import.meta.url), "utf8")};globalThis.Inputs = Inputs;`, context);
  return context.Inputs;
}

test("preset title, note, marker and pool follow the input token", () => {
  const { applyPreset } = browserInputs();
  const same = applyPreset(preset, { token: preset.inputs.token.toLowerCase() });
  assert.equal(same.display.title, preset.display.title);
  assert.equal(same.presetId, preset.id);
  assert.equal(same.raw.marker, preset.inputs.marker);

  const other = applyPreset(preset, { token: OTHER });
  assert.deepEqual({ ...other.display }, {}, "no NVIDIA title or note");
  assert.equal(other.presetId, null);
  assert.equal(other.raw.token, OTHER);
  assert.equal(other.raw.pool, undefined, "the NVDA pool is dropped");
  assert.equal(other.raw.marker, undefined, "the CNBC marker is dropped");
  assert.equal(other.raw.from, preset.inputs.from, "the window stays");

  const ticker = applyPreset(preset, { ticker: "AMD" });
  assert.deepEqual({ ...ticker.display }, {});
  assert.equal(ticker.raw.peers, undefined, "peers are found for AMD, not kept from NVDA");

  const kept = applyPreset(preset, { token: OTHER, marker: "2026-11-08T20:12Z|mine" });
  assert.equal(kept.raw.marker, "2026-11-08T20:12Z|mine", "a marker in the URL stays");
});
