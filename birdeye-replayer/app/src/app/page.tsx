import type { Metadata } from "next";
import { ReplayApp } from "@/components/replay-app";
import { resolveInputs } from "@/lib/inputs";

export const metadata: Metadata = {
  title: "Birdeye Replayer · Birdeye Data",
  description: "Replay any Solana token's chart with tagged wallets marked, or one wallet's trades on one token with a PnL audit, built on the Birdeye Data API.",
};

/**
 * One page, two views. Inputs come from the URL (?view, ?token, ?window,
 * ?wallet) on top of a preset (?preset); the bare URL opens the default preset.
 */
export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { inputs, errors } = resolveInputs(await searchParams);
  return <ReplayApp inputs={inputs} errors={errors} />;
}
