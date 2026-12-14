import { NextResponse } from "next/server";
import { isSolanaAddress } from "@/lib/inputs";
import { resolveApiKey, upstreamError } from "@/server/api-key";
import { guard } from "@/server/guard";
import { tokenChart } from "@/server/services/token-chart";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Token metadata, market data and its whole history for the range picker. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const limited = await guard(request, "chart-token");
  if (limited) return limited;
  const mint = params.get("mint")?.trim() ?? "";
  if (!isSolanaAddress(mint)) return NextResponse.json({ error: "A valid Solana token mint is required (base58, 32–44 characters)." }, { status: 400 });
  const resolved = resolveApiKey();
  if (resolved instanceof NextResponse) return resolved;
  try {
    return NextResponse.json({ ...(await tokenChart(mint, resolved.key)), keySource: resolved.source });
  } catch (error) {
    if (error instanceof Error && /no trading history/.test(error.message)) {
      return NextResponse.json({ error: "Birdeye has no trading history for this address. Is it a token mint (not a wallet)?" }, { status: 404 });
    }
    console.error("token chart failed", error instanceof Error ? error.message : error);
    return upstreamError(error, "Token lookup failed.");
  }
}
