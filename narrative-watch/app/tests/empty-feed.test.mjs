// An empty BNB Chain feed is reported as not read, never as zero launches. Offline: every list comes back empty.
import { test } from "node:test";
import assert from "node:assert/strict";
import { call } from "./helpers.mjs";

process.env.BIRDEYE_API_KEY = "offline-test";
globalThis.fetch = async () => Response.json({ success: true, data: { items: [], has_next: false } });
const { default: snapshot } = await import("../api/snapshot.mjs");

test("zero BNB Chain launches over days is a chain that was not read", async () => {
  const start = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10) + "T00:00:00Z";
  const body = { keywords: "zzz", start, baseline_days: "0", chains: "bsc" };
  const first = await call(snapshot, {}, { method: "POST", body });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.match(first.body.meta.chain_errors.bsc, /no BNB Chain launches/);
  const again = await call(snapshot, {}, { method: "POST", body });
  assert.match(again.body.meta.chain_errors.bsc, /no BNB Chain launches/, "read again, still reported");
});
