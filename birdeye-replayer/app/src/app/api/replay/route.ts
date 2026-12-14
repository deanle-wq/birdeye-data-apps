import { NextResponse } from "next/server";
import { isSolanaAddress } from "@/lib/inputs";
import { resolveApiKey, upstreamError } from "@/server/api-key";
import { guard } from "@/server/guard";
import { walletReplay } from "@/server/services/wallet-replay";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** One wallet's trades on one token, with its ledger audited against Birdeye WAC. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const mint = params.get("mint")?.trim() ?? "";
  const wallet = params.get("wallet")?.trim() ?? "";
  const limited = await guard(request, "replay");
  if (limited) return limited;
  if (!isSolanaAddress(mint) || !isSolanaAddress(wallet)) {
    return NextResponse.json({ error: "A valid Solana wallet and token mint are required (base58, 32–44 characters)." }, { status: 400 });
  }
  if (mint === wallet) {
    return NextResponse.json({ error: "The wallet and the token are the same address. Paste the wallet that traded the token." }, { status: 400 });
  }
  const resolved = resolveApiKey();
  if (resolved instanceof NextResponse) return resolved;
  try {
    const result = await walletReplay({ mint, wallet, apiKey: resolved.key });
    const trades = result.coverage.birdeyeTrades;
    const events = result.mode === "ledger" ? result.row.audit?.ledger.events.length ?? 0 : result.events.length;
    if (trades === 0 && events === 0) {
      return NextResponse.json({ error: "Birdeye has no trades or balance changes for this wallet on this token.", code: "empty" }, { status: 404 });
    }
    return NextResponse.json({ ...result, keySource: resolved.source });
  } catch (error) {
    console.error("wallet replay failed", error instanceof Error ? error.message : error);
    return upstreamError(error, "Replay data failed");
  }
}
