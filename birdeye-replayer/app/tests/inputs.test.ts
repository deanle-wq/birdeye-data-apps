import assert from "node:assert/strict";
import test from "node:test";
import { GET as replayRoute } from "../src/app/api/replay/route";
import { GET as chartTokenRoute } from "../src/app/api/chart/token/route";
import {
  DEFAULT_PRESET,
  formatWindow,
  inputsToSearch,
  missingInputs,
  parseWindow,
  PRESETS,
  resolveInputs,
  resolveWindow,
} from "../src/lib/inputs";

const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const WALLET = "5g1mPDQMYUc7ic4DwaSGHkvgdykbFZsjiswR8eKfdn8E";

test("every preset in the index loads, has a reference and complete inputs", () => {
  assert.ok(PRESETS.length >= 2);
  assert.ok(PRESETS.some((preset) => preset.id === DEFAULT_PRESET));
  for (const preset of PRESETS) {
    const { inputs, errors } = resolveInputs({ preset: preset.id });
    assert.deepEqual(errors, [], preset.id);
    assert.equal(inputs.view, preset.view);
    assert.deepEqual(missingInputs(inputs), [], `${preset.id} is ready to load`);
  }
  assert.ok(PRESETS.some((preset) => preset.view === "chart") && PRESETS.some((preset) => preset.view === "wallet"));
});

test("the bare URL opens the default preset; explicit inputs replace it", () => {
  assert.equal(resolveInputs({}).inputs.preset, DEFAULT_PRESET);
  const own = resolveInputs({ token: WIF, window: "24h" }).inputs;
  assert.equal(own.preset, null);
  assert.equal(own.view, "chart");
  assert.deepEqual(own.window, { kind: "preset", preset: "24h" });
  const wallet = resolveInputs({ wallet: WALLET, token: WIF }).inputs;
  assert.equal(wallet.view, "wallet", "a wallet in the URL means the wallet view");
  // The original's share links keep working.
  const legacy = resolveInputs({ mint: WIF, from: "1764547200", to: "1765152000" }).inputs;
  assert.equal(legacy.token, WIF);
  assert.deepEqual(legacy.window, { kind: "range", from: 1764547200, to: 1765152000 });
});

test("a preset with an override keeps the preset's other values", () => {
  const { inputs } = resolveInputs({ preset: "wif-chart", window: "30d" });
  assert.equal(inputs.token, WIF);
  assert.deepEqual(inputs.window, { kind: "preset", preset: "30d" });
});

test("windows: named periods, unix or ISO ranges; anything else is refused", () => {
  assert.deepEqual(parseWindow("7D"), { kind: "preset", preset: "7d" });
  assert.deepEqual(parseWindow("2026-11-01..2026-11-08"), { kind: "range", from: 1793491200, to: 1794096000 });
  assert.deepEqual(parseWindow("2026-11-01T12:00..2026-11-01T18:00"), { kind: "range", from: 1793534400, to: 1793556000 });
  assert.equal(parseWindow("yesterday"), null);
  assert.equal(parseWindow("1762560000..1761955200"), null, "end before start");
  assert.equal(parseWindow(""), null);
  assert.equal(formatWindow(parseWindow("1761955200..1762560000")), "1761955200..1762560000");
  const bounds = { from: 1_700_000_000, to: 1_700_000_000 + 120 * 86_400 };
  assert.equal(resolveWindow(null, bounds, []).to - resolveWindow(null, bounds, []).from, 7 * 86_400, "automatic is the last 7 days on an old token");
  const young = { from: bounds.to - 3 * 86_400, to: bounds.to };
  assert.deepEqual(resolveWindow(null, young, []), young, "automatic is the full history on a young token");
});

test("bad inputs come back as readable errors, never as a silent default", () => {
  const { errors, inputs } = resolveInputs({ token: "not-a-mint", window: "soon", preset: "nope", view: "video" });
  assert.equal(errors.length, 4);
  assert.match(errors.join(" "), /Unknown preset "nope"/);
  assert.match(errors.join(" "), /Unknown view "video"/);
  assert.match(errors.join(" "), /not a Solana address/);
  assert.match(errors.join(" "), /Window "soon" is not valid/);
  assert.deepEqual(missingInputs(inputs), ["token"]);
  assert.deepEqual(missingInputs({ view: "wallet", token: WIF, wallet: "" }), ["wallet"]);
});

test("share links round-trip through the address bar", () => {
  const chart = { view: "chart" as const, token: WIF, window: parseWindow("launch"), wallet: "" };
  assert.deepEqual(resolveInputs(new URLSearchParams(inputsToSearch(chart))).inputs, { ...chart, preset: null });
  const wallet = { view: "wallet" as const, token: WIF, wallet: WALLET, window: null };
  assert.deepEqual(resolveInputs(new URLSearchParams(inputsToSearch(wallet))).inputs, { ...wallet, preset: null });
});

test("routes refuse bad addresses before spending anything", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  process.env.BIRDEYE_API_KEY = "offlineTestKey0123456789abcd";
  process.env.RATE_LIMIT_PER_MINUTE = "0";
  try {
    const badMint = await chartTokenRoute(new Request("http://localhost/api/chart/token?mint=0xdeadbeef"));
    assert.equal(badMint.status, 400);
    assert.match((await badMint.json()).error, /Solana token mint/);
    const badWallet = await replayRoute(new Request(`http://localhost/api/replay?mint=${WIF}&wallet=hello`));
    assert.equal(badWallet.status, 400);
    const same = await replayRoute(new Request(`http://localhost/api/replay?mint=${WIF}&wallet=${WIF}`));
    assert.equal(same.status, 400);
    assert.match((await same.json()).error, /same address/);
  } finally {
    delete process.env.RATE_LIMIT_PER_MINUTE;
    if (saved === undefined) delete process.env.BIRDEYE_API_KEY;
    else process.env.BIRDEYE_API_KEY = saved;
  }
});

test("no server key: routes answer 503 with what to set", async () => {
  const saved = process.env.BIRDEYE_API_KEY;
  delete process.env.BIRDEYE_API_KEY;
  process.env.RATE_LIMIT_PER_MINUTE = "0";
  try {
    const response = await replayRoute(new Request(`http://localhost/api/replay?mint=${WIF}&wallet=${WALLET}`));
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /BIRDEYE_API_KEY/);
  } finally {
    delete process.env.RATE_LIMIT_PER_MINUTE;
    if (saved !== undefined) process.env.BIRDEYE_API_KEY = saved;
  }
});
