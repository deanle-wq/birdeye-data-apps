// The engine on fixed data: market clock, carry-forward gap, closed stretches, pool check, timeline series.
import { test } from "node:test";
import assert from "node:assert/strict";
import { gapRows, marketCalendar, marketHours, pickInterval, poolCheck, session, stretches, summary } from "../api/_lib/compare.mjs";
import { series } from "../api/_lib/timeline.mjs";

const et = (s) => Date.parse(`${s}:00-05:00`) / 1000; // November 2026 = EST

test("US market clock in New York time, daylight saving included", () => {
  assert.equal(session(et("2026-11-06T10:00")), "regular"); // Fri
  assert.equal(session(et("2026-11-06T04:00")), "extended");
  assert.equal(session(et("2026-11-06T19:55")), "extended");
  assert.equal(session(et("2026-11-06T20:00")), "closed");
  assert.equal(session(et("2026-11-07T12:00")), "closed"); // Sat
  assert.equal(session(et("2026-11-09T03:55")), "closed"); // Mon overnight
  assert.equal(session(Date.parse("2026-07-15T13:30:00Z") / 1000), "regular"); // 9:30 EDT
  assert.equal(session(Date.parse("2026-07-15T13:29:00Z") / 1000), "extended");
});

test("US market holidays and early closes", () => {
  const closed = ["2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25", "2027-03-26", "2027-06-18", "2027-07-05", "2027-12-24"];
  for (const day of closed) assert.equal(session(Date.parse(`${day}T16:00:00Z`) / 1000), "closed", day);
  for (const day of ["2026-11-25", "2026-12-24", "2027-12-31", "2026-07-02"]) assert.equal(session(Date.parse(`${day}T16:00:00Z`) / 1000), "regular", day);
  assert.equal(session(et("2026-11-27T12:59")), "regular"); // the day after Thanksgiving closes at 1pm
  assert.equal(session(et("2026-11-27T13:00")), "extended");
  assert.equal(session(et("2026-11-27T17:00")), "closed");
  assert.equal(marketCalendar(2028).closed.has("12-31"), false); // 1 January 2028 is a Saturday: not moved
});

test("bar size by window length and age", () => {
  const now = et("2026-12-07T12:00");
  assert.equal(pickInterval(et("2026-11-06T04:00"), et("2026-11-09T20:00"), now), "5m");
  assert.equal(pickInterval(now - 10 * 86400, now, now), "15m");
  assert.equal(pickInterval(now - 40 * 86400, now, now), "1H");
  assert.equal(pickInterval(now - 70 * 86400, now - 68 * 86400, now), "1H"); // too old for 5m stock bars
});

// Hourly token bars Fri 4pm → Mon 6am ET; the other tokens (the reference) trade around the clock too.
const hours = [];
for (let t = et("2026-11-06T16:00"); t <= et("2026-11-09T06:00"); t += 3600) hours.push(t);
const sunday = et("2026-11-08T15:00");
const monday = et("2026-11-09T04:00");
const token = hours.map((t) => ({ t, c: t < sunday ? 188 : 178.5, v: 1000 }));
const peers = { provider: "birdeye-peers", seconds: 3600, peers: [], bars: hours.map((t) => ({ t, c: t < sunday ? 188.08 : t < monday ? 180 : 178.85 })) };

// What the API does with the other tokens: their market-hours bars are the reference, all of them the second line.
const held = { ...peers, bars: marketHours(peers.bars) };

test("while the market is closed the reference stays at its last market-hours price", () => {
  const rows = gapRows(token, held, peers);
  const sun = rows.find((r) => r.t === et("2026-11-08T18:00"));
  assert.equal(sun.ref, 188.08);
  assert.equal(sun.refT, et("2026-11-06T19:00"));
  assert.equal(sun.live, 180);
  assert.ok(Math.abs(sun.gap - (178.5 / 188.08 - 1) * 100) < 1e-9); // a drift all tokens share is visible
  const [s] = stretches(rows, 3600);
  assert.deepEqual([s.ref_before, s.ref_reopen, s.gap_end_pct, s.others_end_pct], [188.08, 178.85, -5.09, -4.3]);
  assert.equal(s.priced_pct, 103.8);
  const sum = summary(rows, 3600);
  assert.equal(sum.widest_gap_closed_pct, -5.09);
  assert.equal(sum.widest_gap_to_others_closed_pct, 0.83);
});

test("the reference first prints a bar after the reopen: that bar counts as the reopening price", () => {
  const late = { ...peers, bars: marketHours(peers.bars).filter((b) => b.t !== monday) };
  const [s] = stretches(gapRows(token, late, peers), 3600);
  assert.equal(s.open_ended, false);
  assert.deepEqual([s.ref_reopen, s.reopen_at, s.priced_pct], [178.85, monday + 3600, 103.8]);
  // the market reopened and the other tokens have not traded yet: no price, and not "still closed"
  const none = { ...peers, bars: marketHours(peers.bars).filter((b) => b.t < monday) };
  const [n] = stretches(gapRows(token, none, peers), 3600);
  assert.deepEqual([n.ref_reopen, n.reopen_at, n.open_ended], [null, null, false]);
});

test("gap is measured bar by bar; closed hours come from the US clock", () => {
  const rows = gapRows(token, peers);
  const sat = rows.find((r) => r.t === et("2026-11-07T12:00"));
  assert.equal(sat.closed, true);
  assert.equal(sat.ref, 188.08);
  assert.equal(sat.refT, sat.t);
  assert.ok(Math.abs(sat.gap - (188 / 188.08 - 1) * 100) < 1e-9);
  const mon = rows.find((r) => r.t === monday);
  assert.equal(mon.closed, false);
  assert.equal(mon.ref, 178.85);
  assert.equal(rows.find((r) => r.t === et("2026-11-06T17:00")).closed, false);
});

test("one closed stretch: the reference at reopening and the share the token matched", () => {
  const rows = gapRows(token, peers);
  const [s, ...rest] = stretches(rows, 3600);
  assert.equal(rest.length, 0);
  assert.equal(s.start, et("2026-11-06T20:00"));
  assert.equal(s.end, monday);
  assert.equal(s.minutes, 56 * 60);
  assert.equal(s.ref_before, 188.08);
  assert.equal(s.token_start, 188);
  assert.equal(s.token_end, 178.5);
  assert.equal(s.ref_reopen, 178.85);
  assert.equal(s.priced_pct, Math.round(((178.5 - 188.08) / (178.85 - 188.08)) * 1000) / 10); // 103.8
  assert.equal(s.gap_end_pct, Math.round((178.5 / 180 - 1) * 10000) / 100);
  const sum = summary(rows, 3600);
  assert.equal(sum.widest_gap_closed_pct, s.widest_gap_pct);
  assert.equal(sum.volume_closed_usd, 56 * 1000);
});

test("without a reference: closed hours still come from the clock, no gap", () => {
  const rows = gapRows(token, null);
  assert.ok(rows.every((r) => r.gap === null));
  assert.equal(rows.find((r) => r.t === et("2026-11-07T12:00")).closed, true);
  assert.equal(summary(rows, 3600).median_abs_gap_open_pct, null);
});

test("pool check reads a pool quoted either way round", () => {
  const bars = [{ t: 1, c: 100 }, { t: 2, c: 101 }];
  assert.equal(poolCheck(bars, [{ t: 1, c: 100.5 }, { t: 2, c: 101 }]).max_abs_gap_pct, 0.5);
  assert.equal(poolCheck(bars, [{ t: 1, c: 1 / 100 }, { t: 2, c: 1 / 101 }]).max_abs_gap_pct, 0);
  assert.equal(poolCheck(bars, []), null);
});

test("timeline fills every day between deploy waves", () => {
  const d = (s) => Date.parse(`${s}T12:00:00Z`) / 1000;
  const out = series([{ deployed_unix: d("2026-06-05") }, { deployed_unix: d("2026-06-09") }, { deployed_unix: d("2026-06-09") }, { deployed_unix: null }]);
  assert.equal(out.rows.length, 5);
  assert.deepEqual(out.rows[0], ["2026-06-05", 1, 1]);
  assert.deepEqual(out.rows[2], ["2026-06-07", 0, 1]);
  assert.deepEqual(out.rows.at(-1), ["2026-06-09", 2, 3]);
  assert.deepEqual(out.peak, { date: "2026-06-09", new_tokens: 2 });
});
