import { NextResponse } from "next/server";
import { isSolanaAddress } from "@/lib/inputs";
import { resolveApiKey, upstreamError } from "@/server/api-key";
import { guard } from "@/server/guard";
import { tokenContext } from "@/server/services/analyze-token";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** A token's chart and prices: what the wallet replay draws on. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const mint = params.get("mint")?.trim() ?? "";
  const limited = await guard(request, "token");
  if (limited) return limited;

  if (!isSolanaAddress(mint)) {
    return NextResponse.json({ error: "A valid Solana token mint is required (base58, 32–44 characters)." }, { status: 400 });
  }
  const resolved = resolveApiKey();
  if (resolved instanceof NextResponse) return resolved;

  try {
    const context = await tokenContext(mint, resolved.key);
    if (context.candles.length === 0) {
      return NextResponse.json({ error: "Birdeye has no trading history for this address. Is it a token mint (not a wallet)?" }, { status: 404 });
    }
    return NextResponse.json({ ...context, keySource: resolved.source });
  } catch (error) {
    console.error("token context failed", error instanceof Error ? error.message : error);
    return upstreamError(error, "Token lookup failed.");
  }
}
