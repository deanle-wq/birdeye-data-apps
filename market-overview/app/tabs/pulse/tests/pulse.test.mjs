// One smoke test per preset (all Birdeye cards + the RPC heartbeat), refusals, the source calculations on fixed samples,
// and who may start a Birdeye read (offline, with a stubbed fetch).
// Live checks need BIRDEYE_API_KEY; the heartbeat needs only network access to a Solana RPC.
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { callBudget, heartbeatRoute, pulseRoute, supplyRoute } from "../api/_lib/routes.mjs";
import { collectAddresses, sanitizeAccount } from "../api/_lib/pulse.mjs";
import { exactReviver } from "../api/_lib/birdeye.mjs";
import { clear } from "../api/_lib/cache.mjs";
import { computeUnitLimit } from "../api/_lib/providers/solana-rpc.mjs";
import * as inputs from "../api/_lib/inputs.mjs";

const hasKey = Boolean(process.env.BIRDEYE_API_KEY);
const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };
const dir = new URL("../presets/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("index.json", dir)));
const presets = index.presets.map((id) => JSON.parse(readFileSync(new URL(`${id}.json`, dir))));

test("preset files are complete", () => {
  assert.ok(index.presets.includes(index.default));
  for (const p of presets) {
    assert.equal(p.inputs.chain, "solana");
    assert.deepEqual(inputs.cards(p.inputs.cards.join(",")), inputs.CARDS, "every module is a card");
  }
});

for (const p of presets) {
  test(`preset ${p.id}: every Birdeye card answers`, live, async () => {
    const i = p.inputs;
    const r = await pulseRoute({ chain: i.chain, cards: inputs.BIRDEYE_CARDS.join(","), signature: i.signature, account: i.account, token: i.token, owner: i.owner, days: String(i.days) });
    assert.equal(r.status, 200, r.body?.error);
    for (const id of inputs.BIRDEYE_CARDS) assert.ok(r.body.cards[id]?.ok, `${id}: ${r.body.cards[id]?.error}`);
    assert.equal(r.body.cards.market.data.items.length, i.days);
    assert.ok(r.body.cards.transaction.data.transaction.instructions.length > 0);
    assert.ok(Object.keys(r.body.cards["account-batch"].data.batch).length <= inputs.MAX_ACCOUNTS);
    assert.equal(typeof r.body.cards.token.data.metadata.supply, "string", "supply kept exact");
  });
}

test("the heartbeat reads a Solana RPC (no Birdeye key needed)", { skip: process.env.OFFLINE === "1" && "OFFLINE=1" }, async () => {
  const r = await heartbeatRoute({ chain: "solana" });
  if (r.status === 503) return; // public RPCs can rate-limit; the route then answers 503 with a message
  assert.equal(r.status, 200);
  assert.ok(r.body.data.computeConsumed > 0 && r.body.data.computeLimit >= r.body.data.computeConsumed);
});

test("bad input is refused before any API call", async () => {
  const good = { signature: presets[0].inputs.signature, account: presets[0].inputs.account, token: presets[0].inputs.token };
  const cases = [
    { ...good, chain: "dogechain" },
    { ...good, chain: "base" },
    { ...good, cards: "market,charts" },
    { ...good, cards: "transaction", signature: "abc" },
    { ...good, cards: "account", account: "0x1111111111111111111111111111111111111111" },
    { ...good, cards: "token", token: "" },
    { ...good, cards: "market", days: "1" },
    { ...good, cards: "market", days: "365" },
    { ...good, cards: "heartbeat" },
  ];
  for (const q of cases) {
    const r = await pulseRoute(q);
    assert.equal(r.status, 400, JSON.stringify(q));
    assert.ok(r.body.error.length > 10);
  }
  assert.equal((await heartbeatRoute({ chain: "base" })).status, 400);
  assert.equal((await supplyRoute({ mints: "not-a-mint" })).status, 400);
  assert.equal((await supplyRoute({ mints: "" })).status, 400);
});

test("only the inputs a card needs are required", () => {
  const market = inputs.pulse({ cards: "market" });
  assert.equal(market.signature, null);
  const inventory = inputs.pulse({ cards: "inventory", owner: presets[0].inputs.account });
  assert.equal(inventory.signature, null, "an owner replaces the signature");
  assert.throws(() => inputs.pulse({ cards: "inventory" }), /signature/);
});

test("missing key gives a clear 503 for the Birdeye cards", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  try {
    const r = await pulseRoute({ cards: "market" });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /BIRDEYE_API_KEY/);
  } finally {
    if (saved) process.env.BIRDEYE_API_KEY = saved;
  }
});

test("source calculations on fixed samples", () => {
  // collect_address_fields: address-like fields, deduped, in order, the featured account first
  const tx = { signers: ["S"], instructions: [{ program_id: "P".repeat(32) }], token_balance_changes: [{ address: "A".repeat(44), owner: "O".repeat(43), mint: "M".repeat(44) }, { address: "A".repeat(44) }] };
  assert.deepEqual(collectAddresses(tx, ["F".repeat(44)]), ["F".repeat(44), "P".repeat(32), "A".repeat(44), "O".repeat(43)]);
  // sanitize_account: raw data dropped, parsed arrays capped at 16
  const clean = sanitizeAccount({ data: "raw", lamports: "5", data_parsed: { list: Array.from({ length: 20 }, (_, n) => n) } });
  assert.equal(clean.data, undefined);
  assert.equal(clean.data_parsed.list.length, 16);
  // stringify_exact_integers: big integers survive as exact strings
  const parsed = JSON.parse('{"supply": 12345678901234567890, "decimals": 6}', exactReviver);
  assert.equal(typeof parsed.supply, "string");
  assert.equal(parsed.decimals, 6);
  // SetComputeUnitLimit(1_400_000): tag 2 + u32 little-endian, base58-encoded here
  const bytes = [2, 0xc0, 0x5c, 0x15, 0x00];
  const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let n = bytes.reduce((acc, b) => acc * 256n + BigInt(b), 0n), enc = "";
  while (n > 0n) { enc = ALPHABET[Number(n % 58n)] + enc; n /= 58n; }
  assert.equal(computeUnitLimit([{ programId: "ComputeBudget111111111111111111111111111111", data: enc }]), 1_400_000);
  assert.equal(computeUnitLimit([{ programId: "Other", data: enc }]), null);
});

/* ── who may start a Birdeye read (offline: fake key, stubbed fetch) ── */

const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";

/** Stubs fetch with Birdeye-shaped answers and a fake key; returns the list of called paths. */
function fakeBirdeye() {
  const saved = { fetch: globalThis.fetch, key: process.env.BIRDEYE_API_KEY };
  const calls = [];
  process.env.BIRDEYE_API_KEY = "test-key-not-real";
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    calls.push(u.pathname);
    let data = {};
    if (u.pathname === "/market/v1/blockchain-metrics") {
      const end = Number(u.searchParams.get("time")) || 1_765_000_000;
      data = { items: Array.from({ length: 10 }, (_, i) => ({ unix_time: end - i * 86_400, volume_usd: 1e9 + i, trade_count: 1e6, active_trading_tokens: 1e4, stable_coin_market_cap: 1e10 })), has_more: true };
    } else if (u.pathname === "/blockchain/v1/transaction/detail") {
      data = { signers: ["E1onLBSnNwvUmZw1mNZrpCSA6EDLAu4fCAzCtCApxuky"], slot: 1, fee: 5000, instructions: [{ name: "swap", program_id: "P".repeat(32) }], token_balance_changes: [{ mint: JUP }], log_messages: ["ok"] };
    } else if (u.pathname === "/blockchain/v1/account/detail") data = { lamports: 1 };
    else if (u.pathname === "/blockchain/v1/account/token-accounts") data = [];
    else if (u.pathname === "/blockchain/v1/token/metadata") data = { supply: 1 };
    return new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { "content-type": "application/json" } });
  };
  clear();
  return {
    calls,
    restore() {
      globalThis.fetch = saved.fetch;
      if (saved.key) process.env.BIRDEYE_API_KEY = saved.key;
      else delete process.env.BIRDEYE_API_KEY;
      clear();
    },
  };
}

const presetQuery = () => {
  const i = presets[0].inputs;
  return { chain: i.chain, cards: inputs.BIRDEYE_CARDS.join(","), signature: i.signature, account: i.account, token: i.token, owner: i.owner, days: String(i.days) };
};

test("a GET serves the preset from one shared read; refresh=1 and parts of the preset add no calls", async () => {
  const fake = fakeBirdeye();
  try {
    const first = await pulseRoute(presetQuery());
    assert.equal(first.status, 200);
    assert.equal(first.body.preset, presets[0].id);
    const spent = fake.calls.length;
    assert.ok(spent > 0 && spent <= callBudget(inputs.pulse(presetQuery())), `${spent} calls`);
    assert.equal((await pulseRoute({ ...presetQuery(), refresh: "1" })).status, 200);
    assert.equal((await pulseRoute({ ...presetQuery(), nonce: "x" })).status, 200);
    const part = await pulseRoute({ cards: "market", days: "10" });
    assert.equal(part.status, 200);
    assert.deepEqual(Object.keys(part.body.cards), ["market"]);
    assert.equal(part.body.cards.market.data.items.length, 10, "cut to the last 10 buckets");
    assert.equal(fake.calls.length, spent, "no new Birdeye calls");
    assert.match(first.cache, /s-maxage=60/);
    assert.equal(first.body.limits.live_reads_per_hour, 6);
  } finally {
    fake.restore();
  }
});

test("a GET with other inputs answers 409 without calling Birdeye; the POST (start) reads them", async () => {
  const fake = fakeBirdeye();
  try {
    const query = { cards: "token", token: JUP };
    const refused = await pulseRoute(query);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.start_required, true);
    assert.match(refused.body.error, /Press Load/);
    assert.equal(fake.calls.length, 0);
    for (const q of [{ ...query, refresh: "1" }, { cards: "market", days: "60" }]) assert.equal((await pulseRoute(q)).status, 409, JSON.stringify(q));
    assert.equal(fake.calls.length, 0, "refresh=1 or more days than a preset start nothing");
    const started = await pulseRoute(query, { start: true });
    assert.equal(started.status, 200);
    assert.equal(started.cache, "no-store, max-age=0");
    assert.equal(fake.calls.length, 1);
    assert.equal((await pulseRoute(query)).status, 200, "a read from the last minute is served");
    assert.equal(fake.calls.length, 1);
  } finally {
    fake.restore();
  }
});

test("the handler: a POST counts toward the heavy limit (6 an hour per visitor), bad input does not", async () => {
  const fake = fakeBirdeye();
  const { default: handler } = await import("../api/pulse.mjs");
  const call = (method, query, ip) => new Promise((resolve, reject) => {
    const headers = {};
    const response = {
      statusCode: 200,
      setHeader(name, value) { headers[name.toLowerCase()] = value; },
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve({ status: this.statusCode, body, headers }); return this; },
    };
    handler({ method, query, headers: { "x-forwarded-for": ip } }, response).catch(reject);
  });
  try {
    const ip = `203.0.113.${Math.floor(Math.random() * 200) + 1}`;
    const query = { cards: "token", token: JUP };
    assert.equal((await call("GET", query, ip)).status, 409);
    assert.equal((await call("POST", { ...query, token: "bad" }, ip)).status, 400);
    for (let n = 1; n <= 6; n += 1) assert.equal((await call("POST", query, ip)).status, 200, `POST ${n}`);
    const over = await call("POST", query, ip);
    assert.equal(over.status, 429);
    assert.match(over.body.error, /6 an hour/);
    assert.equal((await call("GET", { ...query, refresh: "1" }, ip)).status, 200, "GET still serves the recent read");
    assert.equal((await call("DELETE", query, ip)).status, 405);
  } finally {
    fake.restore();
  }
});
