// The shared request line: what a page waits for goes ahead of census pages, and censuses take turns.
import test from "node:test";
import assert from "node:assert/strict";
import { birdeyeClient, scheduler } from "../api/_lib/birdeye.mjs";

const settle = () => new Promise((r) => setTimeout(r, 400));

test("page calls go ahead of census pages; two censuses alternate", async () => {
  const line = scheduler({ start: 1000, floor: 5, ceil: 1000 });
  const order = [];
  const ask = (name, lane, key) => line.slot(lane, key).then(() => order.push(name));
  for (const n of ["a1", "a2", "a3", "a4"]) ask(n, "census", "A");
  for (const n of ["b1", "b2"]) ask(n, "census", "B");
  for (const n of ["p1", "p2"]) ask(n, "first");
  await settle();
  assert.equal(order.length, 8);
  assert.deepEqual(order.slice(0, 2), ["p1", "p2"]);
  assert.deepEqual(order.slice(2), ["a1", "b1", "a2", "b2", "a3", "a4"]);
});

test("a busy page cannot stop a census: one slot in five is the census's", async () => {
  const line = scheduler({ start: 1000, ceil: 1000 });
  const order = [];
  for (let i = 0; i < 9; i++) line.slot("first").then(() => order.push("p"));
  line.slot("census", "A").then(() => order.push("A"));
  await settle();
  assert.equal(order.indexOf("A"), 4);
});

test("calls refused together count as one hit, and the rate stops at its floor", () => {
  let t = 10_000;
  const line = scheduler({ start: 12, floor: 5, now: () => t });
  for (let i = 0; i < 8; i++) line.hit();
  assert.ok(Math.abs(line.rate - 10.2) < 1e-9);
  for (let i = 0; i < 30; i++) { t += 600; line.hit(); }
  assert.equal(line.rate, 5);
});

test("a call the page waits for outlives a burst of 429s", async () => {
  const real = globalThis.fetch;
  let n = 0;
  globalThis.fetch = async () => (++n <= 3 ? new Response("{}", { status: 429 }) : new Response(JSON.stringify({ success: true, data: { ok: 1 } })));
  try {
    const ctx = birdeyeClient("placeholder");
    assert.deepEqual(await ctx.get("/defi/token_overview?address=x"), { ok: 1 });
    assert.equal(ctx.calls, 4);
  } finally { globalThis.fetch = real; }
});
