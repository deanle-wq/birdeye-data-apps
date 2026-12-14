"use client";

import type { ReplayInputs } from "@/lib/inputs";
import { Studio } from "./studio";
import { WalletReplay } from "./wallet-replay";

/** Picks the view; a new set of inputs remounts it, so nothing stale carries over. */
export function ReplayApp({ inputs, errors }: { inputs: ReplayInputs; errors: string[] }) {
  const key = JSON.stringify(inputs);
  return inputs.view === "wallet"
    ? <WalletReplay key={key} initial={inputs} inputErrors={errors} />
    : <Studio key={key} initial={inputs} inputErrors={errors} />;
}
