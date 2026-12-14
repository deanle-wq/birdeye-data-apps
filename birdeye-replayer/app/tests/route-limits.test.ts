import assert from "node:assert/strict";
import test from "node:test";
import { GET as chartTags } from "../src/app/api/chart/tags/route";
import { GET as chartToken } from "../src/app/api/chart/token/route";
import { GET as ohlcv } from "../src/app/api/ohlcv/route";
import { GET as replay } from "../src/app/api/replay/route";
import { GET as walletToken } from "../src/app/api/token/route";

const MINT = "EnAtbbo1AZWmuXA5PH1Gn4UgGpiTzzmaGbJpLWgjpump";

function get(path: string, ip: string) {
  return new Request(`http://localhost${path}`, { headers: { "x-forwarded-for": ip } });
}

// No key anywhere: requests that pass the limiter stop at the key check, so
// nothing here reaches Birdeye.
function withoutKey(run: () => Promise<void>) {
  return async () => {
    const saved = process.env.BIRDEYE_API_KEY;
    delete process.env.BIRDEYE_API_KEY;
    process.env.RATE_LIMIT_PER_MINUTE = "1";
    try {
      await run();
    } finally {
      delete process.env.RATE_LIMIT_PER_MINUTE;
      if (saved !== undefined) process.env.BIRDEYE_API_KEY = saved;
    }
  };
}

test("the chart and wallet views keep separate token rate limits", withoutKey(async () => {
  const ip = "10.0.0.1";
  assert.notEqual((await walletToken(get(`/api/token?mint=${MINT}`, ip))).status, 429);
  assert.equal((await walletToken(get(`/api/token?mint=${MINT}`, ip))).status, 429, "the wallet bucket is spent");
  assert.notEqual((await chartToken(get(`/api/chart/token?mint=${MINT}`, ip))).status, 429, "the chart still has its own budget");
  assert.equal((await chartToken(get(`/api/chart/token?mint=${MINT}`, ip))).status, 429);
}));

test("candles get three times the base limit", withoutKey(async () => {
  const ip = "10.0.0.2";
  const window = "from=1790000000&to=1790086400&timeframe=1H";
  // RATE_LIMIT_PER_MINUTE=1 with the OHLCV multiplier of 3: three live requests, then 429.
  for (let i = 0; i < 3; i += 1) assert.notEqual((await ohlcv(get(`/api/ohlcv?mint=${MINT}&${window}`, ip))).status, 429);
  assert.equal((await ohlcv(get(`/api/ohlcv?mint=${MINT}&${window}`, ip))).status, 429);
}));

test("with APP_ACCESS_KEY set, every data route asks for it before anything else", withoutKey(async () => {
  process.env.APP_ACCESS_KEY = "test-only";
  try {
    for (const [route, path] of [[chartToken, "/api/chart/token"], [chartTags, "/api/chart/tags"], [ohlcv, "/api/ohlcv"], [replay, "/api/replay"], [walletToken, "/api/token"]] as const) {
      assert.equal((await route(get(path, "10.0.0.3"))).status, 401, path);
    }
  } finally {
    delete process.env.APP_ACCESS_KEY;
  }
}));
