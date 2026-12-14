import { NextResponse } from "next/server";

export function GET() {
  return NextResponse.json({
    ok: true,
    provider: "birdeye",
    configured: Boolean(process.env.BIRDEYE_API_KEY?.trim()),
    views: ["chart", "wallet"],
    methodology: "wac+balance-reconciliation",
    layers: ["big", "smart_trader", "kol", "sniper", "dev"],
  });
}
