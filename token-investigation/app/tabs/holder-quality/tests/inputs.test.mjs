// Input guards and request checks. No network: every test runs without a key.
// The address and allowlist cases are carried over from the source tool's tests/gate.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isAllowedPath } from "../api/_lib/birdeye.mjs";
import * as inputs from "../api/_lib/inputs.mjs";
import token from "../api/token.mjs";
import holders from "../api/holders.mjs";
import identities from "../api/identities.mjs";
import config from "../api/config.mjs";
import scan from "../api/scan.mjs";
import { issue } from "../api/_lib/ticket.mjs";
import { call, ok, stubFetch } from "./helpers.mjs";

const VALID = "So11111111111111111111111111111111111111112";
const noUpstream = () => stubFetch(async () => {
  throw new Error("upstream must not be called");
});

test("address validation accepts Solana and rejects everything else", () => {
  assert.equal(inputs.isSolanaAddress(VALID), true);
  assert.equal(inputs.isSolanaAddress("0x330990dae53bca4c5811c5362b44c33a47db7777"), false);
  assert.equal(inputs.isSolanaAddress("not-an-address"), false);
  assert.equal(inputs.isSolanaAddress(""), false);
});

test("the Birdeye client allowlist blocks endpoints outside the scan", () => {
  assert.equal(isAllowedPath("GET", "/defi/v3/token/holder?address=x"), true);
  assert.equal(isAllowedPath("POST", "/identity/v1/multiple"), true);
  assert.equal(isAllowedPath("GET", "/defi/v3/token/holder/../../admin"), false, "traversal must not escape the allowlist");
  assert.equal(isAllowedPath("GET", "/defi/v3/token/holder//../admin"), false);
  assert.equal(isAllowedPath("GET", "https://evil.test/defi/v3/token/holder"), false, "must be an origin-relative path");
  assert.equal(isAllowedPath("GET", "/wallet/v0/portfolio"), false);
  assert.equal(isAllowedPath("POST", "/defi/v3/token/holder"), false, "method must match too");
});

test("holder pages stay inside the 10,000 window and the deployment cap", () => {
  assert.deepEqual(inputs.page({}), { offset: 0, limit: 100 });
  assert.deepEqual(inputs.page({ offset: "9900", limit: "100" }), { offset: 9900, limit: 100 });
  for (const query of [{ offset: "-1" }, { offset: "1.5" }, { limit: "0" }, { limit: "101" }, { offset: "9950", limit: "100" }, { offset: "abc" }]) {
    assert.throws(() => inputs.page(query), inputs.InputError, JSON.stringify(query));
  }
  process.env.MAX_SCAN_DEPTH = "500";
  try {
    assert.equal(inputs.maxDepth(), 500);
    assert.deepEqual(inputs.page({ offset: "400", limit: "100" }), { offset: 400, limit: 100 });
    assert.throws(() => inputs.page({ offset: "500", limit: "100" }), /at most 500 holders/);
  } finally {
    delete process.env.MAX_SCAN_DEPTH;
  }
  process.env.MAX_SCAN_DEPTH = "nonsense";
  assert.equal(inputs.maxDepth(), 10000, "a bad cap falls back to the full window");
  delete process.env.MAX_SCAN_DEPTH;
});

test("identity batches are 1 to 100 Solana wallets, deduplicated", () => {
  assert.deepEqual(inputs.addresses([VALID, VALID]), [VALID]);
  assert.throws(() => inputs.addresses([]), inputs.InputError);
  assert.throws(() => inputs.addresses("x"), inputs.InputError);
  assert.throws(() => inputs.addresses(Array(101).fill(VALID)), /at most 100/);
  assert.throws(() => inputs.addresses([VALID, "0xabc"]), /not a Solana wallet/);
});

test("routes refuse bad input with 400 before any API call", async () => {
  const restore = noUpstream();
  const saved = process.env.BIRDEYE_API_KEY;
  process.env.BIRDEYE_API_KEY = saved || "test-key";
  try {
    for (const address of ["", "nope", "0x330990dae53bca4c5811c5362b44c33a47db7777", "<script>", "1".repeat(60)]) {
      const r = await call(token, { query: { address } });
      assert.equal(r.status, 400, `token ${address}`);
      assert.ok(r.body.error);
    }
    const page = await call(holders, { query: { address: VALID, offset: "10000" } });
    assert.equal(page.status, 400);
    const batch = await call(identities, { method: "POST", body: { addresses: ["bad"] } });
    assert.equal(batch.status, 400);
    const notJson = await call(identities, { method: "POST", body: "{not json" });
    assert.equal(notJson.status, 400);
    assert.match(notJson.body.error, /not valid JSON/);
  } finally {
    restore();
    if (saved) process.env.BIRDEYE_API_KEY = saved;
    else delete process.env.BIRDEYE_API_KEY;
  }
});

test("wrong methods answer 405", async () => {
  assert.equal((await call(token, { method: "POST" })).status, 405);
  assert.equal((await call(identities, { method: "GET" })).status, 405);
});

test("a missing key gives a clear 503 and config reports it", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  const restore = noUpstream();
  try {
    const r = await call(token, { query: { address: VALID } });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /BIRDEYE_API_KEY is not set/);
    const c = await call(config);
    assert.equal(c.status, 200);
    assert.equal(c.body.has_key, false);
    assert.equal(c.body.max_depth, 10000);
    assert.deepEqual(c.body.depths, [100, 200, 500, 1000, 5000, 10000]);
  } finally {
    restore();
    if (saved) process.env.BIRDEYE_API_KEY = saved;
  }
});

// A scan as the page runs it, against a stubbed Birdeye: POST /api/scan, then pages and identity batches.
function withStubKey(fn) {
  return async () => {
    const saved = process.env.BIRDEYE_API_KEY;
    process.env.BIRDEYE_API_KEY = "test-key";
    const restore = stubFetch(async (url) => (String(url).includes("/identity/") ? ok({}) : ok({ items: [] })));
    try {
      await fn();
    } finally {
      restore();
      if (saved) process.env.BIRDEYE_API_KEY = saved;
      else delete process.env.BIRDEYE_API_KEY;
    }
  };
}
const json = { "content-type": "application/json" };
const W = `HodrA${"1".repeat(38)}`;

test("a link or a script cannot run a deep page or an identity batch without a scan ticket", withStubKey(async () => {
  const open = await call(holders, { query: { address: VALID, offset: "400", limit: "100" } });
  assert.equal(open.status, 200, "the top 500 holders need no ticket");
  const deep = await call(holders, { query: { address: VALID, offset: "500", limit: "100" } });
  assert.equal(deep.status, 403);
  assert.match(deep.body.error, /Scan holders/);
  const batch = await call(identities, { method: "POST", body: { addresses: [W] } });
  assert.equal(batch.status, 403);
  const forged = await call(identities, { method: "POST", body: { addresses: [W] }, headers: { "x-scan-ticket": `${VALID}.10000.9999999999.forged` } });
  assert.equal(forged.status, 403);
}));

test("POST /api/scan hands out a ticket for one token and depth; a ticket covers only its depth", withStubKey(async () => {
  assert.equal((await call(scan, { method: "GET" })).status, 405);
  assert.equal((await call(scan, { method: "POST", body: { address: VALID, depth: 200 }, headers: { "content-type": "text/plain" } })).status, 415);
  assert.equal((await call(scan, { method: "POST", body: { address: VALID, depth: 300 }, headers: json })).status, 400);
  const r = await call(scan, { method: "POST", body: { address: VALID, depth: 1000 }, headers: json });
  assert.equal(r.status, 200, r.body?.error);
  const ticket = r.body.ticket;
  assert.equal((await call(holders, { query: { address: VALID, offset: "900", limit: "100" }, headers: { "x-scan-ticket": ticket } })).status, 200);
  assert.equal((await call(holders, { query: { address: VALID, offset: "1000", limit: "100" }, headers: { "x-scan-ticket": ticket } })).status, 403);
  assert.equal((await call(holders, { query: { address: W, offset: "900", limit: "100" }, headers: { "x-scan-ticket": ticket } })).status, 403, "another token");
  assert.equal((await call(identities, { method: "POST", body: { addresses: [W] }, headers: { "x-scan-ticket": ticket } })).status, 200);
  const expired = issue(VALID, 1000, Date.now() - 3600 * 1000);
  assert.equal((await call(identities, { method: "POST", body: { addresses: [W] }, headers: { "x-scan-ticket": expired } })).status, 403);
}));

test("deep scans (past 500 holders) are limited per visitor each hour; small scans are not", withStubKey(async () => {
  const visitor = { ...json, "x-forwarded-for": "203.0.113.20" };
  const codes = [];
  for (let i = 0; i < 7; i += 1) codes.push((await call(scan, { method: "POST", body: { address: VALID, depth: 1000 }, headers: visitor })).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 200, 429]);
  assert.match((await call(scan, { method: "POST", body: { address: VALID, depth: 5000 }, headers: visitor })).body.error, /an hour per visitor|limited to/);
  assert.equal((await call(scan, { method: "POST", body: { address: VALID, depth: 200 }, headers: visitor })).status, 200);
}));

test("identity batches are capped per visitor each hour (IDENTITY_BATCHES_PER_HOUR)", withStubKey(async () => {
  process.env.IDENTITY_BATCHES_PER_HOUR = "3";
  try {
    const headers = { "x-forwarded-for": "203.0.113.21", "x-scan-ticket": issue(VALID, 200) };
    const codes = [];
    for (let i = 0; i < 4; i += 1) codes.push((await call(identities, { method: "POST", body: { addresses: [W] }, headers })).status);
    assert.deepEqual(codes, [200, 200, 200, 429]);
    const c = await call(config);
    assert.equal(c.body.identity_batches_per_hour, 3);
    assert.equal(c.body.link_depth, 200);
    assert.equal(c.body.free_depth, 500);
  } finally {
    delete process.env.IDENTITY_BATCHES_PER_HOUR;
  }
}));
