// The market-hours reference uses only trades made since the market last opened. No network calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bars } from "../api/_lib/providers/peers.mjs";

const FRIDAY = 1796414400; // Fri 4 Dec 2026, 3pm New York
const SATURDAY = 1796475600; // Sat 5 Dec, 8am
const MONDAY = 1796634000; // Mon 7 Dec, 4am: the market reopens

test("a price from the weekend is not part of the reference at the reopen", async () => {
  const candles = {
    weekendOnly: [[FRIDAY, 100], [SATURDAY, 90]],
    trades: [[FRIDAY, 100], [MONDAY, 110], [MONDAY + 900, 112]],
  };
  const saved = { fetch: globalThis.fetch, key: process.env.BIRDEYE_API_KEY };
  process.env.BIRDEYE_API_KEY = "placeholder";
  globalThis.fetch = async (input) => {
    const address = new URL(String(input)).searchParams.get("address");
    return Response.json({ success: true, data: { items: candles[address].map(([unix_time, c]) => ({ unix_time, c })) } });
  };
  try {
    const out = await bars([{ chain: "solana", address: "weekendOnly" }, { chain: "solana", address: "trades" }], "NVDA", FRIDAY, MONDAY + 900, "15m", 900);
    const at = (list, t) => list.find((b) => b.t === t)?.c;
    assert.equal(at(out.open, FRIDAY), 100);
    assert.equal(at(out.open, SATURDAY), undefined, "no market-hours bar while the market is closed");
    assert.equal(at(out.open, MONDAY), 110, "only the token that traded after the reopen");
    assert.equal(at(out.open, MONDAY + 900), 112);
    assert.equal(at(out.bars, MONDAY), 100, "the line of the other tokens' latest prices is as before");
  } finally {
    globalThis.fetch = saved.fetch;
    if (saved.key === undefined) delete process.env.BIRDEYE_API_KEY;
    else process.env.BIRDEYE_API_KEY = saved.key;
  }
});
