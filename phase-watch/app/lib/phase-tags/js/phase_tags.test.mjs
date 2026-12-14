// node --test js/phase_tags.test.mjs   (run from the package folder; Node 18+)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hourly, classify, reason, oddsFor, priority, phaseChanges, lpCheck, labelToken } from "./phase_tags.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const data = path.join(root, "testdata");
const stats = JSON.parse(fs.readFileSync(path.join(root, "phase_stats.json"), "utf8"));
const expected = JSON.parse(fs.readFileSync(path.join(data, "expected_outputs.json"), "utf8"));
const fixtures = fs.readdirSync(path.join(data, "fixtures")).filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(fs.readFileSync(path.join(data, "fixtures", f), "utf8")));

test("classifier matches test_vectors.csv hour by hour", () => {
  const [head, ...lines] = fs.readFileSync(path.join(data, "test_vectors.csv"), "utf8").trim().split("\n");
  const cols = head.split(",");
  const by = new Map();
  for (const line of lines) {
    const v = line.split(","); const r = Object.fromEntries(cols.map((c, i) => [c, v[i] ?? ""]));
    if (!by.has(r.symbol)) by.set(r.symbol, []);
    by.get(r.symbol).push(r);
  }
  for (const [sym, rows] of by) {
    const bars = rows.map((r) => ({ t: +r.hour_ts, o: +r.open, h: +r.high, l: +r.low, c: +r.close, v: +r.volume_usd, crash: +r.crash_1h, crashFrom: +r.crash_from_price }));
    classify(bars, +rows[0].supply).forEach((x, i) =>
      assert.deepEqual([x.phase, String(x.wave), x.flags.join("|")], [rows[i].expected_phase, rows[i].expected_wave, rows[i].expected_flags], `${sym} ${rows[i].hour_utc}`));
  }
});

for (const fx of fixtures) {
  test(`${fx.symbol}: raw 15m candles to tags, reasons, odds, risk and alerts`, () => {
    const lab = classify(hourly(fx.candles, fx.start), fx.supply);
    assert.deepEqual(lab.map((r) => [r.phase, r.wave, r.flags]), fx.python_labels);
    const exp = expected[fx.symbol];
    lab.forEach((r, i) => {
      r.capped = false;
      const o = oddsFor(r, stats);
      assert.deepEqual([r.t, reason(r), o.scope, priority(r, o.odds)], [exp.hours[i].t, exp.hours[i].reason, exp.hours[i].odds_scope, exp.hours[i].risk]);
    });
    const out = labelToken({ candles: fx.candles, supply: fx.supply, startTs: fx.start, stats, now: exp.now });
    assert.deepEqual(out.alerts.map((a) => ({ t: a.t, from: a.from, to: a.to, wave: a.wave, reason: a.reason, odds_scope: a.odds?.scope ?? null, risk: a.risk })), exp.alerts);
    const n = out.now;
    assert.deepEqual({ phase: n.phase, wave: n.wave, flags: n.flags, reason: n.reason, odds_scope: n.odds.scope, risk: n.risk, since: n.since }, exp.current);
  });
}

test("alerts are debounced: one-hour blips never fire, FOMO and rugs fire at once", () => {
  const mk = (p) => p.map((phase, i) => ({ t: i * 3600, phase }));
  const to = (p, until = 1e9) => phaseChanges(mk(p), until).map((c) => c.to);
  assert.deepEqual(to(["RUNNING", "COOLING", "RUNNING", "RUNNING"]), []);
  assert.deepEqual(to(["RUNNING", "COOLING", "COOLING"]), ["COOLING"]);
  assert.deepEqual(to(["RUNNING", "FOMO", "RUNNING", "RUNNING"]), ["FOMO", "RUNNING"]);
  assert.deepEqual(to(["COOLING", "RUG_NOW"]), ["RUG_NOW"]);
  assert.deepEqual(to(["RUNNING", "FOMO"], 3600), []);
});

test("tokens older than 90 days get no odds and no deep flag", () => {
  const fx = fixtures.find((f) => f.symbol === "BLOB");
  const out = labelToken({ candles: fx.candles, supply: fx.supply, startTs: fx.start, stats, now: expected.BLOB.now, tested: false });
  assert.equal(out.now.odds, null);
  assert.ok(out.hours.every((r) => !r.flags.includes("deep")));
});

test("LP check flags liquidity that moves more than price explains", () => {
  const candles = Array.from({ length: 8 }, (_, k) => [1000 + 900 * k, 1, 1, 1, 1, 0]);
  const liq = (first, last) => Array.from({ length: 70 }, (_, k) => ({ unix_time: 1000 + 6000 - 60 * k, liquidity_usd: k === 0 ? first : last }));
  assert.equal(lpCheck(liq(100, 100), candles).status, "normal");
  assert.equal(lpCheck(liq(50, 100), candles).status, "pulled");
  assert.equal(lpCheck(liq(150, 100), candles).status, "added");
  assert.equal(lpCheck(liq(100, 100).slice(0, 10), candles), null);
});
