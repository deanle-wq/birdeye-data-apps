// A lasting rate limit is reported, not shown as "still building" for ever. Offline: every call is refused.
process.env.BIRDEYE_API_KEY = "offline-test";
process.env.PAIR_REFUSED_AFTER_MS = "1500";
import { test } from "node:test";
import assert from "node:assert/strict";

let refuse = true;
globalThis.fetch = async () => (refuse
  ? Response.json({ success: false, message: "Too many requests" }, { status: 429 })
  : Response.json({ success: true, data: { items: [] } }));

const { birdeyeClient, refusingSince } = await import("../api/_lib/birdeye.mjs");

test("refusals are reported once they have lasted, and cleared by the first answer", async () => {
  const ctx = birdeyeClient();
  const waiting = ctx.get("/defi/price?address=x", "solana", { lane: "census", key: "q" }).catch(() => null);
  assert.equal(refusingSince(), null, "a burst is not reported");
  await new Promise((resolve) => setTimeout(resolve, 2500));
  assert.match(String(refusingSince()), /^\d{4}-\d\d-\d\dT/);
  refuse = false;
  await waiting;
  assert.equal(refusingSince(), null);
});
