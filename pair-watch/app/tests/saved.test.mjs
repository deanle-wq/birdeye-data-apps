// The saved snapshot is read through the API, so a private deploy hands it out only with the key. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { call } from "./helpers.mjs";

delete process.env.BIRDEYE_API_KEY;
const { default: pair } = await import("../api/pair.mjs");

test("view=saved answers without a Birdeye key, only for a preset, and only with the access key", async () => {
  const saved = await call(pair, { view: "saved", preset: "ttwo-gta6" });
  assert.equal(saved.status, 200);
  assert.ok(saved.body.totals.tokens > 0);
  for (const preset of ["", "nope", "../ttwo-gta6", "index"]) assert.equal((await call(pair, { view: "saved", preset })).status, 404, preset);
  process.env.APP_ACCESS_KEY = "team-key";
  try {
    assert.equal((await call(pair, { view: "saved", preset: "ttwo-gta6" })).status, 401);
    const mine = await call(pair, { view: "saved", preset: "ttwo-gta6" }, { headers: { "x-app-key": "team-key" } });
    assert.equal(mine.status, 200);
    assert.equal(mine.headers["cache-control"], "private, no-store");
  } finally {
    delete process.env.APP_ACCESS_KEY;
  }
});
