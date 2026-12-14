// The engine on made-up transfer rows: window splitting, coverage under a budget, counting, the clock. No network calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { splitWindow, readFlow, normalize, tally, buildClock, SOL_NATIVE, WSOL } from "../api/_lib/flow.mjs";

const W = "Gt6MM3JA2HeJRU7x6tp5yUBVZrTFeMscs6S5gg8BpRqd";
const KRAKEN = "2p23ikTG1Da7ah7B4mtZNN2P68NfZHGPuuD6rcABCv3q";
const OTHER = "8CAAyVNz1a3MFJ7qQ6HwqSHoNnWpwTuGbbctwGCXbvwj";
const row = (t, extra = {}) => ({ unix_time: t, flow: "out", from_address: W, to_address: OTHER, token_address: SOL_NATIVE, ui_amount: 1, value: 100, tx_hash: `tx${t}`, token_info: { symbol: "SOL", decimals: 9 }, ...extra });

test("a full window is cut by its own density, newest piece first, without gaps", () => {
  const rows = Array.from({ length: 100 }, (_, i) => row(1000 + i * 2)); // 100 rows over 200 s → ~0.5 a second
  const pieces = splitWindow([0, 3599], rows);
  assert.ok(pieces.length >= 20 && pieces.length <= 32, `${pieces.length} pieces`);
  assert.equal(pieces[0][1], 3599);
  assert.equal(pieces.at(-1)[0], 0);
  for (let i = 1; i < pieces.length; i += 1) assert.equal(pieces[i][1] + 1, pieces[i - 1][0]);
});

test("readFlow splits full windows and counts only the newest contiguous part when the budget runs out", async () => {
  // one transfer every 10 s from 0 to 99,990
  const all = Array.from({ length: 10_000 }, (_, i) => row(i * 10));
  const read = async (_w, _f, [a, b]) => all.filter((r) => r.unix_time >= a && r.unix_time <= b).slice(0, 100);
  const full = await readFlow(W, "out", 0, 99_999, 1000, read);
  assert.equal(full.rows.length, 10_000);
  assert.equal(full.coveredFrom, 0);
  const capped = await readFlow(W, "out", 0, 99_999, 12, read);
  assert.ok(capped.budgetSpent);
  assert.ok(capped.coveredFrom > 0);
  assert.equal(capped.rows.length, all.filter((r) => r.unix_time >= capped.coveredFrom).length, "no half-counted windows");
});

test("a rate-limited window stops coverage there; a missing key stops everything", async () => {
  const read = async (_w, _f, [a]) => { if (a < 50_000) { const e = new Error("rate limit"); e.status = 429; throw e; } return [row(a)]; };
  const r = await readFlow(W, "out", 0, 99_999 + 29 * 86400, 50, read);
  assert.ok(r.coveredFrom > 0);
  assert.equal(r.softError, "rate limit");
  const fatal = async () => { const e = new Error("BIRDEYE_API_KEY is not set on the server."); e.status = 503; throw e; };
  await assert.rejects(readFlow(W, "out", 0, 100, 10, fatal), /BIRDEYE_API_KEY/);
});

test("tally keeps moves to the own entity apart and buckets by hour", () => {
  const rows = [row(3600), row(3700, { to_address: KRAKEN, value: 500 }), row(7300, { flow: "in", from_address: OTHER, to_address: W, value: 50 }), row(7400, { from_address: OTHER })]
    .map((r) => normalize(r, W)).filter(Boolean);
  assert.equal(rows.length, 3, "a row that is not this wallet's is dropped");
  const out = tally(rows, { from: 3600, to: 10_799, coveredFrom: 3600, bucket: 3600, labels: { [KRAKEN]: { entity: "Kraken", label: "Kraken Deposit Wallet" } }, excludeEntity: "kraken" });
  assert.equal(out.totals.out.transfers, 1);
  assert.equal(out.totals.in.transfers, 1);
  assert.deepEqual(out.totals.internal, { transfers: 1, usd: 500, entity: "kraken" });
  assert.deepEqual(out.series.map((b) => [b.out, b.in]), [[1, 0], [0, 1]]);
});

test("the clock groups transfers to a label into batches and times the last one", () => {
  const day = 86400;
  const t0 = 1_000_000;
  const rows = [t0, t0 + 600, t0 + 7 * day, t0 + 12 * day].map((t) => normalize(row(t, { to_address: KRAKEN, ui_amount: 10, value: 1000 }), W));
  rows.push(normalize(row(t0 + 3 * day, { token_address: WSOL, ui_amount: 5 }), W)); // to another address: not in the clock
  const k = buildClock(rows, { destination: { kind: "name", value: "kraken" }, labels: { [KRAKEN]: { entity: "Kraken", label: "Kraken Deposit Wallet" } }, token: "SOL", gapSeconds: day, now: t0 + 13 * day });
  assert.equal(k.totals.batches, 3);
  assert.equal(k.totals.transfers, 4);
  assert.equal(k.last_batch.amount, 10);
  assert.equal(k.last_gap_days, 5);
  assert.equal(k.median10_gap_days, 6);
  assert.equal(k.since_last_s, day);
  assert.equal(k.status, "waiting");
  assert.equal(k.batches[0].i, 3, "newest batch first");
  const none = buildClock(rows, { destination: { kind: "address", value: W }, labels: {}, token: "", gapSeconds: day, now: t0 });
  assert.equal(none.status, "none");
});
