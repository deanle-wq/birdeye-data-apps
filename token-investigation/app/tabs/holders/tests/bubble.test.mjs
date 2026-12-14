// Offline: the bubble map calculation (bubble.js) against fixed samples and the source snapshot.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Bubble = require("../bubble.js");

test("sorts by balance and cuts to the view", () => {
  const items = [{ owner: "a", ui_amount: 1 }, { owner: "b", ui_amount: 5 }, { owner: "c", ui_amount: 3 }];
  assert.deepEqual(Bubble.topHolders(items, 2).map((h) => h.owner), ["b", "c"]);
});

test("shares of supply, and null without a supply", () => {
  const holders = Array.from({ length: 60 }, (_, i) => ({ owner: `w${i}`, ui_amount: 60 - i }));
  const s = Bubble.summary(holders, 10_000);
  assert.equal(s.top1, 0.6);
  assert.equal(s.mapped, 60);
  assert.equal(Bubble.summary(holders, null).top10, null);
});

test("rank clusters: 1-30 inner, 31-140 middle, 141+ outer", () => {
  assert.equal(Bubble.ringOf(0).id, "inner");
  assert.equal(Bubble.ringOf(29).id, "inner");
  assert.equal(Bubble.ringOf(30).id, "middle");
  assert.equal(Bubble.ringOf(139).id, "middle");
  assert.equal(Bubble.ringOf(140).id, "outer");
  const holders = Array.from({ length: 200 }, (_, i) => ({ ui_amount: 1 }));
  assert.deepEqual(Bubble.ringTotals(holders, 1000).map((r) => r.count), [30, 110, 60]);
});

test("layout is deterministic and radius stays within 2-24 px", () => {
  const holders = Array.from({ length: 50 }, (_, i) => ({ ui_amount: 1000 / (i + 1) }));
  const a = Bubble.layout(holders, 1e6, 800, 460);
  const b = Bubble.layout(holders, 1e6, 800, 460);
  assert.deepEqual(a, b);
  assert.ok(a.every((n) => n.r >= 2 && n.r <= 24));
  assert.equal(a[0].r, 24);
  assert.equal(a.filter((n) => n.top).length, 10);
});

