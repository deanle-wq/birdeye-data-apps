import assert from "node:assert/strict";
import test from "node:test";
import { GET as tags } from "../src/app/api/chart/tags/route";
import { GET as chartToken } from "../src/app/api/chart/token/route";
import { GET as ohlcv } from "../src/app/api/ohlcv/route";
import { GET as replay } from "../src/app/api/replay/route";
import { GET as walletToken } from "../src/app/api/token/route";
import { findPreset, resolveInputs, resolveWindow } from "../src/lib/inputs";
import { autoTimeframe, snapRange, targetCandles } from "../src/lib/range";
import type { TokenChart } from "../src/server/services/token-chart";

/**
 * One live run per preset through the same API routes the page calls.
 * Skipped without BIRDEYE_API_KEY; spends Birdeye compute units when run.
 */
const live = { skip: process.env.BIRDEYE_API_KEY ? false : "BIRDEYE_API_KEY not set", timeout: 300_000 };
const get = (path: string) => new Request(`http://localhost${path}`, { headers: { "x-forwarded-for": "smoke" } });
process.env.RATE_LIMIT_PER_MINUTE = "0";

test("preset wif-chart: token history, candles and tag layers", live, async () => {
  const preset = findPreset("wif-chart")!;
  const { inputs } = resolveInputs({ preset: preset.id });
  const tokenResponse = await chartToken(get(`/api/chart/token?mint=${inputs.token}`));
  assert.equal(tokenResponse.status, 200, await tokenResponse.clone().text());
  const chart = await tokenResponse.json() as TokenChart;
  assert.ok(chart.history.length > 10, "history for the range picker");
  const range = resolveWindow(inputs.window, chart.bounds, chart.history);
  const timeframe = autoTimeframe(range, targetCandles(15));
  const frame = snapRange(range, timeframe);
  const query = `mint=${inputs.token}&from=${frame.from}&to=${frame.to}&timeframe=${timeframe}`;
  const candleResponse = await ohlcv(get(`/api/ohlcv?${query}`));
  assert.equal(candleResponse.status, 200);
  const { candles } = await candleResponse.json() as { candles: unknown[] };
  assert.ok(candles.length > 50, `${candles.length} ${timeframe} candles`);
  const tagResponse = await tags(get(`/api/chart/tags?${query}&layers=big,smart_trader,kol,sniper,dev&names=1`));
  assert.equal(tagResponse.status, 200);
  const body = await tagResponse.json() as { events: Array<{ layer: string }>; notes: string[] };
  const layers = new Set(body.events.map((event) => event.layer));
  console.log(`wif-chart: ${chart.token.symbol}, ${candles.length} × ${timeframe}, ${body.events.length} tag events (${[...layers].join(", ")}), notes: ${body.notes.join(" | ") || "none"}, CU token ${chart.usage?.cu}`);
  assert.ok(body.events.length > 0, "at least one marked trade");
});

test("preset wif-wallet: token context and an audited wallet replay", live, async () => {
  const { inputs } = resolveInputs({ preset: "wif-wallet" });
  const [tokenResponse, replayResponse] = await Promise.all([
    walletToken(get(`/api/token?mint=${inputs.token}`)),
    replay(get(`/api/replay?mint=${inputs.token}&wallet=${inputs.wallet}`)),
  ]);
  assert.equal(tokenResponse.status, 200, await tokenResponse.clone().text());
  assert.equal(replayResponse.status, 200, await replayResponse.clone().text());
  const context = await tokenResponse.json() as { candles: unknown[]; token: { symbol?: string } };
  const result = await replayResponse.json() as {
    mode: string; baseline: { totalUsd: number; buys: number; sells: number };
    row: { totalUsd: number; audit?: { confidence: string; deltaUsd: number } };
    coverage: { birdeyeTrades: number; decodedFills: number; balanceEvents?: number };
    usage: { cu: number; requests: number }; elapsedMs: number;
  };
  assert.ok(context.candles.length > 1);
  assert.ok(result.coverage.birdeyeTrades > 0, "Birdeye knows this wallet traded the token");
  console.log(`wif-wallet: mode ${result.mode}, Birdeye WAC ${result.baseline.totalUsd.toFixed(2)} (${result.baseline.buys}/${result.baseline.sells}), ledger ${result.row.totalUsd.toFixed(2)} ${result.row.audit ? `${result.row.audit.confidence} Δ ${result.row.audit.deltaUsd.toFixed(2)}` : ""}, coverage ${JSON.stringify(result.coverage)}, ${result.usage.requests} requests, ${result.usage.cu} CU, ${(result.elapsedMs / 1000).toFixed(1)} s`);
});
