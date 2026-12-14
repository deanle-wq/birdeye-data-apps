// node --test tests/live.test.mjs   (from app/)
// One live smoke test per preset, live inputs that were never presets, and bad-input tests.
// Live checks need BIRDEYE_API_KEY and are skipped without it; the input checks run offline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CODES } from "../js/phase_tags.mjs";
import { InputError, listPresets, loadPreset, MAX_TOKENS, resolveInputs } from "../js/inputs.mjs";
import { BirdeyeError } from "../js/birdeye.mjs";
import { tagToken } from "../js/live.mjs";
import { formatTag } from "../js/cli.mjs";

const hasKey = Boolean(process.env.BIRDEYE_API_KEY);
const live = { skip: !hasKey && "BIRDEYE_API_KEY not set" };
const RISKS = ["high", "watch", "info"];

for (const id of listPresets().presets) {
  const preset = loadPreset(id);
  test(`preset ${id} (${preset.inputs.tokens.length} tokens): every token gets a phase, wave, reason and risk`, live, async () => {
    const { chain, alertHours, tokens } = resolveInputs({ preset: id });
    const now = Math.floor(Date.now() / 1000);
    for (const token of tokens) {
      const tag = await tagToken(token.address, { chain, now });
      const n = tag.result.now;
      const who = token.label ?? token.address;
      assert.ok(CODES.includes(n.phase), `${who}: phase ${n.phase}`);
      assert.ok(Number.isInteger(n.wave) && n.wave >= 0, `${who}: wave`);
      assert.ok(n.reason.length > 10, `${who}: reason`);
      assert.ok(RISKS.includes(n.risk), `${who}: risk`);
      assert.ok(n.since <= now, `${who}: since`);
      assert.equal(Boolean(n.odds), tag.tested, `${who}: odds only for tokens up to 90 days old`);
      assert.ok(tag.result.hours.length >= 3, `${who}: hours`);
      assert.match(formatTag(token, tag, { alertHours, now }), /Phase changes, last \d+ hours:/);
    }
  });
}

test("a large, old token (JUP) is tagged without backtest odds", live, async () => {
  const tag = await tagToken("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
  assert.ok(CODES.includes(tag.result.now.phase));
  assert.equal(tag.tested, false);
  assert.equal(tag.result.now.odds, null);
});

test("a valid address with no market answers with a readable 404", live, async () => {
  await assert.rejects(tagToken("9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin"), (error) => {
    assert.equal(error.status, 404);
    assert.match(error.message, /no price or market cap/);
    return true;
  });
});

test("invalid addresses and chains are refused before any API call", async () => {
  const bad = [["", "solana"], ["abc", "solana"], ["<b>", "solana"], ["x".repeat(60), "solana"],
    ["0x940181a94A35A4569E4529A3CDfB74e38FD98631", "solana"], ["4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump", "base"], ["0x1234", "bsc"]];
  for (const [address, chain] of bad) {
    await assert.rejects(tagToken(address, { chain }), InputError, `${address} on ${chain}`);
  }
  await assert.rejects(tagToken("4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump", { chain: "tron" }), /Unknown chain/);
});

test("inputs: addresses win over the preset, duplicates drop, limits hold", () => {
  const a = "4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump";
  const r = resolveInputs({ addresses: [a, a], alertHours: "24" });
  assert.deepEqual(r, { preset: null, chain: "solana", alertHours: 24, tokens: [{ address: a, label: null }] });
  assert.equal(resolveInputs({}).preset, listPresets().default);
  assert.equal(resolveInputs({ addresses: ["0x940181A94A35A4569E4529A3CDFB74E38FD98631"], chain: "BASE" }).tokens[0].address, "0x940181a94a35a4569e4529a3cdfb74e38fd98631");
  assert.throws(() => resolveInputs({ preset: "nope" }), /Unknown preset/);
  for (const h of [0, 721, 1.5, "x", ""]) assert.throws(() => resolveInputs({ alertHours: h }), /Alert window/);
  assert.throws(() => resolveInputs({ addresses: Array.from({ length: MAX_TOKENS + 1 }, () => a) }), /Too many tokens/);
});

test("missing key gives a clear 503 without calling Birdeye", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  try {
    await assert.rejects(tagToken("4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump"), (error) => {
      assert.ok(error instanceof BirdeyeError);
      assert.equal(error.status, 503);
      assert.match(error.message, /BIRDEYE_API_KEY is not set/);
      return true;
    });
  } finally {
    if (saved) process.env.BIRDEYE_API_KEY = saved;
  }
});
