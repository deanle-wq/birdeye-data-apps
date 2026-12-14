// One smoke test per preset, plus inputs that were never presets.
// Live checks need BIRDEYE_API_KEY; without it they are skipped.
// Each preset run costs one holder page and one identity batch (about 330 CU).
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import token from "../api/token.mjs";
import holders from "../api/holders.mjs";
import identities from "../api/identities.mjs";
import scan from "../api/scan.mjs";
import { call, hasKey } from "./helpers.mjs";

const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };
const dir = new URL("../presets/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("index.json", dir)));
const presets = index.presets.map((id) => JSON.parse(readFileSync(new URL(`${id}.json`, dir))));

test("preset files are complete", () => {
  assert.ok(index.presets.includes(index.default));
  for (const preset of presets) {
    assert.match(preset.inputs.address, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/, preset.id);
    assert.ok([100, 200, 500, 1000, 5000, 10000].includes(preset.inputs.depth), `${preset.id} depth`);
    assert.ok(preset.label, `${preset.id} label`);
    if (preset.snapshot) {
      const s = preset.snapshot;
      assert.ok(s.label && s.token?.symbol && !Number.isNaN(Date.parse(s.observedAt)), `${preset.id} snapshot header`);
      assert.ok(Array.isArray(s.identities) && s.identities.every((i) => i.address && i.domain && i.domainsTotal >= 1), `${preset.id} snapshot rows`);
    }
  }
});

for (const preset of presets) {
  test(`preset ${preset.id} (${preset.inputs.address}) loads every section`, live, async () => {
    const address = preset.inputs.address;
    // as the page does: start the scan (POST /api/scan), then send its ticket with each step
    const started = await call(scan, { method: "POST", body: { address, depth: preset.inputs.depth }, headers: { "content-type": "application/json" } });
    assert.equal(started.status, 200, started.body?.error);
    const headers = { "x-scan-ticket": started.body.ticket };
    const t = await call(token, { query: { address } });
    assert.equal(t.status, 200, t.body?.error);
    assert.ok(t.body.token.symbol, "token symbol");

    const limit = Math.min(100, preset.inputs.depth);
    const page = await call(holders, { query: { address, offset: "0", limit: String(limit) } });
    assert.equal(page.status, 200, page.body?.error);
    assert.ok(page.body.items.length > 0, "holder wallets");

    const batch = await call(identities, { method: "POST", body: { addresses: page.body.items.map((item) => item.address) }, headers });
    assert.equal(batch.status, 200, batch.body?.error);
    assert.equal(batch.body.checked, new Set(page.body.items.map((item) => item.address)).size);
    assert.ok(batch.body.identities.length > 0, ".sol holder wallets (the directory and certificate count)");
  });
}

test("a large token outside the presets answers with holders", live, async () => {
  // Only one short holder page is read here, to keep CU low.
  const address = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"; // USDC
  const page = await call(holders, { query: { address, offset: "0", limit: "20" } });
  assert.equal(page.status, 200, page.body?.error);
  assert.ok(page.body.items.length > 0);
});

test("a wallet address (not a token) returns no holders, so the page can say so", live, async () => {
  const address = "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1";
  const page = await call(holders, { query: { address, offset: "0", limit: "10" } });
  assert.equal(page.status, 200, page.body?.error);
  assert.equal(page.body.items.length, 0);
  assert.equal(page.body.end, true);
});
