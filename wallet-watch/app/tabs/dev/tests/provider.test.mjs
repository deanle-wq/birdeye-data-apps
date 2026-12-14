// pump.fun is a needed provider: when it does not answer, the route says so clearly. No real network calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { call } from "./helpers.mjs";

test("pump.fun down → 502 with a message that names pump.fun", async () => {
  process.env.PUMPFUN_API_URL = "http://127.0.0.1:9"; // nothing listens here
  const savedKey = process.env.BIRDEYE_API_KEY;
  process.env.BIRDEYE_API_KEY = savedKey || "test-key-not-used";
  try {
    const { default: dev } = await import("../api/dev.mjs");
    const r = await call(dev, { wallet: "Gt6MM3JA2HeJRU7x6tp5yUBVZrTFeMscs6S5gg8BpRqd" });
    assert.equal(r.status, 502);
    assert.match(r.body.error, /pump\.fun/);
    assert.match(r.body.error, /only from pump\.fun/);
  } finally {
    if (savedKey) process.env.BIRDEYE_API_KEY = savedKey; else delete process.env.BIRDEYE_API_KEY;
  }
});
