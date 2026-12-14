// The scan rules against a stubbed Birdeye, so they run without a key or network.
// The stub follows the source tool's scanFetch in tests/gate.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import token from "../api/token.mjs";
import holders from "../api/holders.mjs";
import identities from "../api/identities.mjs";
import { issue } from "../api/_lib/ticket.mjs";
import { call, ok, stubFetch } from "./helpers.mjs";

const MINT = "So11111111111111111111111111111111111111112";
const W1 = `HodrA${"1".repeat(38)}`;
const W2 = `HodrB${"1".repeat(38)}`;
const W3 = `HodrC${"1".repeat(38)}`;
const W4 = `HodrD${"1".repeat(38)}`;

function withKey(fn) {
  return async () => {
    const saved = process.env.BIRDEYE_API_KEY;
    process.env.BIRDEYE_API_KEY = "test-key";
    try {
      await fn();
    } finally {
      if (saved) process.env.BIRDEYE_API_KEY = saved;
      else delete process.env.BIRDEYE_API_KEY;
    }
  };
}

test("token metadata maps name, symbol and logo", withKey(async () => {
  const restore = stubFetch(async (url, options) => {
    assert.match(String(url), /\/defi\/v3\/token\/meta-data\/single\?address=/);
    assert.equal(options.headers["x-chain"], "solana");
    return ok({ name: "Wrapped SOL", symbol: "SOL", logo_uri: "https://logo.test/sol.png" });
  });
  try {
    const r = await call(token, { query: { address: MINT } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.token, { name: "Wrapped SOL", symbol: "SOL", logo: "https://logo.test/sol.png" });
    assert.match(r.headers["cache-control"], /s-maxage=600/);
  } finally {
    restore();
  }
}));

test("no metadata answers 404 with a message", withKey(async () => {
  const restore = stubFetch(async () => ok(null));
  try {
    const r = await call(token, { query: { address: MINT } });
    assert.equal(r.status, 404);
    assert.match(r.body.error, /no token at this Solana address/);
  } finally {
    restore();
  }
}));

test("a holder page keeps positive balances and counts every row for paging", withKey(async () => {
  const restore = stubFetch(async (url) => {
    const target = new URL(String(url));
    assert.equal(target.pathname, "/defi/v3/token/holder");
    assert.equal(target.searchParams.get("ui_amount_mode"), "scaled");
    assert.equal(target.searchParams.get("limit"), "4");
    return ok({ items: [
      { owner: W1, ui_amount: 5 },
      { owner: W2, ui_amount: 0 },
      { owner: "", ui_amount: 3 },
      { owner: W3, ui_amount: "2.5" },
    ] });
  });
  try {
    const r = await call(holders, { query: { address: MINT, offset: "0", limit: "4" } });
    assert.equal(r.status, 200, r.body.error);
    assert.deepEqual(r.body.items, [{ address: W1, balance: 5 }, { address: W3, balance: 2.5 }]);
    assert.equal(r.body.rows, 4);
    assert.equal(r.body.end, false, "a full page means there may be more");
  } finally {
    restore();
  }
}));

test("a short page marks the end of the holder list", withKey(async () => {
  const restore = stubFetch(async () => ok({ items: [{ owner: W1, ui_amount: 1 }] }));
  try {
    const r = await call(holders, { query: { address: MINT, limit: "100" } });
    assert.equal(r.body.rows, 1);
    assert.equal(r.body.end, true);
  } finally {
    restore();
  }
}));

test("identities keep wallets with owned .sol domains only", withKey(async () => {
  const restore = stubFetch(async (url, options) => {
    assert.match(String(url), /\/identity\/v1\/multiple$/);
    assert.equal(options.method, "POST");
    assert.deepEqual(JSON.parse(options.body), { addresses: [W1, W2, W3, W4] });
    return ok({
      [W1]: { type: "wallet", domains: ["alpha.sol", "beta.sol"], domains_total: 2 },
      [W2]: { type: "protocol", domains: ["pool.sol"], domains_total: 1 },
      [W3]: { type: "wallet", domains: [], domains_total: 0, label: "Some wallet" },
      [W4]: { type: "wallet", label: "named.sol", domains_total: 3 },
    });
  });
  try {
    const r = await call(identities, { method: "POST", body: { addresses: [W1, W2, W3, W4] }, headers: { "x-scan-ticket": issue(MINT, 200) } });
    assert.equal(r.status, 200, r.body.error);
    assert.equal(r.body.checked, 4);
    assert.deepEqual(r.body.identities, [
      { address: W1, domain: "alpha.sol", domainsTotal: 2 },
      { address: W4, domain: "named.sol", domainsTotal: 3 },
    ]);
  } finally {
    restore();
  }
}));

test("a plan without the identity endpoint gets a plain message", withKey(async () => {
  const restore = stubFetch(async () => ({ ok: false, status: 403, json: async () => ({ success: false }) }));
  try {
    const r = await call(identities, { method: "POST", body: { addresses: [W1] }, headers: { "x-scan-ticket": issue(MINT, 200) } });
    assert.equal(r.status, 502);
    assert.match(r.body.error, /Premium, Business or Enterprise/);
  } finally {
    restore();
  }
}));

test("a 429 is retried, then the page answers", withKey(async () => {
  let calls = 0;
  const restore = stubFetch(async () => {
    calls += 1;
    if (calls === 1) return { ok: false, status: 429, headers: new Headers({ "retry-after": "0" }), json: async () => ({}) };
    return ok({ items: [] });
  });
  try {
    const r = await call(holders, { query: { address: MINT } });
    assert.equal(r.status, 200);
    assert.equal(calls, 2);
  } finally {
    restore();
  }
}));

test("an upstream failure becomes a readable error", withKey(async () => {
  const restore = stubFetch(async () => ({ ok: false, status: 500, json: async () => ({ message: "upstream down" }) }));
  try {
    const r = await call(holders, { query: { address: MINT } });
    assert.equal(r.status, 502);
    assert.match(r.body.error, /upstream down/);
  } finally {
    restore();
  }
}));
