import { cleanSymbol } from "@/lib/symbol";
import { BirdeyeClient } from "../birdeye/client";
import type { BirdeyeCandle, BirdeyeTopTrader } from "../birdeye/types";
import type { ApiUsage } from "../birdeye/usage";
import type { LedgerResult } from "../pnl/ledger";
import { cached } from "./cache";
import { chooseInterval, HISTORY_FLOOR } from "./wallet-ledger";

export interface BuiltInPnlRow {
  counts?: { total_buy?: number | string; total_sell?: number | string; total_trade?: number | string };
  quantity?: {
    total_bought_amount?: number | string;
    total_sold_amount?: number | string;
    holding?: number | string;
  };
  cashflow_usd?: {
    total_invested?: number | string;
    total_sold?: number | string;
    current_value?: number | string;
  };
  pnl?: {
    realized_profit_usd?: number | string;
    unrealized_usd?: number | string;
    total_usd?: number | string;
    total_percent?: number | string;
  };
  pricing?: { current_price?: number | null; avg_buy_cost?: number | null; avg_sell_cost?: number | null };
}

export interface BoardRow {
  wallet: string;
  tags: string[];
  source: "birdeye-wac" | "audited-ledger";
  realizedUsd: number;
  unrealizedUsd: number;
  totalUsd: number;
  holding: number;
  boughtUsd: number;
  soldUsd: number;
  buys: number;
  sells: number;
  avgBuyPrice: number;
  avgSellPrice: number;
  firstTradeAt?: number;
  lastTradeAt?: number;
  audit?: {
    confidence: "high" | "medium" | "low";
    reasons: string[];
    birdeyeTotalUsd: number;
    deltaUsd: number;
    reconciledQuantityDelta: number;
    exactExecutionRatio: number;
    unknownBasisRatio: number;
    truncated: boolean;
    eventCount: number;
    /** Mark used for unrealized PnL, so a replay can land on the same total. */
    spotPriceUsd?: number;
    ledger: LedgerResult;
  };
}

export interface TokenAnalysis {
  token: { mint: string; name?: string; symbol?: string; logo?: string; decimals?: number };
  solPriceUsd: number;
  spotPriceUsd: number;
  /** Circulating supply and market cap, for entry market cap in the video. */
  market?: { circulatingSupply: number; marketCapUsd: number; holders: number };
  generatedAt: number;
  methodology: "wac+balance-reconciliation";
  candles: BirdeyeCandle[];
  /** Birdeye requests and compute units this analysis spent. */
  usage?: ApiUsage;
  keySource?: "server";
}

const number = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

export function builtInRows(response: unknown): Record<string, BuiltInPnlRow> {
  const body = response as { data?: { data?: Record<string, BuiltInPnlRow> } };
  return body.data?.data ?? {};
}

export function rowFromBuiltIn(candidate: BirdeyeTopTrader, pnl: BuiltInPnlRow): BoardRow {
  return {
    wallet: candidate.owner,
    tags: candidate.tags ?? [],
    source: "birdeye-wac",
    realizedUsd: number(pnl.pnl?.realized_profit_usd ?? candidate.realizedPnl),
    unrealizedUsd: number(pnl.pnl?.unrealized_usd ?? candidate.unrealizedPnl),
    totalUsd: number(pnl.pnl?.total_usd ?? candidate.totalPnl),
    holding: number(pnl.quantity?.holding ?? candidate.holdVolume),
    boughtUsd: number(pnl.cashflow_usd?.total_invested ?? candidate.volumeBuyUSD),
    soldUsd: number(pnl.cashflow_usd?.total_sold ?? candidate.volumeSellUSD),
    buys: number(pnl.counts?.total_buy ?? candidate.tradeBuy),
    sells: number(pnl.counts?.total_sell ?? candidate.tradeSell),
    avgBuyPrice: number(pnl.pricing?.avg_buy_cost ?? candidate.avgBuyPrice),
    avgSellPrice: number(pnl.pricing?.avg_sell_cost ?? candidate.avgSellPrice),
    firstTradeAt: candidate.firstTradeUnixTime,
    lastTradeAt: candidate.lastTradeUnixTime,
  };
}

/**
 * The token half of an analysis with no trader board: metadata, market data,
 * spot and SOL prices, and the token's whole chart. The wallet replay draws
 * on this, so a wallet's token never pays for a Top Traders sweep.
 */
async function tokenContextUncached(mint: string, apiKey: string): Promise<TokenAnalysis> {
  const client = new BirdeyeClient(apiKey);
  const now = Math.floor(Date.now() / 1_000);
  const [metadata, solPriceUsd, tokenPriceUsd, market, daily] = await Promise.all([
    client.tokenMetadata(mint),
    client.tokenPrice("So11111111111111111111111111111111111111112"),
    client.tokenPrice(mint),
    client.tokenMarketData(mint).catch(() => null),
    // Daily bars from the floor find where the token's history starts.
    client.ohlcv(mint, HISTORY_FLOOR, now, "1D"),
  ]);
  const listedAt = daily[0]?.unixTime ?? now - 30 * 86_400;
  const chartFrom = Math.max(HISTORY_FLOOR, listedAt - 3_600);
  const interval = chooseInterval(now - chartFrom);
  // Young tokens get finer bars than one per day.
  const candles = interval === "1D" && daily.length > 0 ? daily : await client.ohlcv(mint, chartFrom, now, interval);
  return {
    token: { mint, name: metadata?.name, symbol: cleanSymbol(metadata?.symbol), logo: metadata?.logo_uri, decimals: metadata?.decimals },
    generatedAt: now,
    methodology: "wac+balance-reconciliation",
    solPriceUsd,
    spotPriceUsd: tokenPriceUsd > 0 ? tokenPriceUsd : candles.at(-1)?.c ?? 0,
    market: market ?? undefined,
    candles,
    usage: client.usage(),
  };
}

export function tokenContext(mint: string, apiKey = process.env.BIRDEYE_API_KEY ?? ""): Promise<TokenAnalysis> {
  return cached(apiKey, `context:${mint}`, () => tokenContextUncached(mint, apiKey));
}
