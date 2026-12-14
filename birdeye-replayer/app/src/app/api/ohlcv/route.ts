import { NextResponse } from "next/server";
import { isSolanaAddress } from "@/lib/inputs";
import { expectedCandleCount, isReplayTimeframe, MAX_REPLAY_CANDLES } from "@/lib/replay-timeframe";
import { resolveApiKey, upstreamError } from "@/server/api-key";
import { guard } from "@/server/guard";
import { replayCandles } from "@/server/services/replay-candles";

export const runtime = "nodejs";

export async function GET(request: Request) {
  // Timeframe switches fetch candles often; allow more of these per minute.
  const limited = await guard(request, "ohlcv", 3);
  if (limited) return limited;
  const params = new URL(request.url).searchParams;
  const mint = params.get("mint")?.trim() ?? "";
  const timeframe = params.get("timeframe") ?? "";
  const from = Number(params.get("from"));
  const to = Number(params.get("to"));
  if (!isSolanaAddress(mint) || !isReplayTimeframe(timeframe) || !Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from <= 0 || to <= from) {
    return NextResponse.json({ error: "Valid mint, timeframe, from and to are required." }, { status: 400 });
  }
  if (expectedCandleCount(from, to, timeframe) > MAX_REPLAY_CANDLES) {
    return NextResponse.json({ error: `This timeframe exceeds the ${MAX_REPLAY_CANDLES.toLocaleString()}-candle replay limit.` }, { status: 400 });
  }
  const resolved = resolveApiKey();
  if (resolved instanceof NextResponse) return resolved;

  try {
    return NextResponse.json({ timeframe, candles: await replayCandles({ mint, from, to, timeframe, apiKey: resolved.key }) });
  } catch (error) {
    return upstreamError(error, "OHLCV request failed.");
  }
}
