// Server-side input validation. The browser twin is ../../inputs.js.

const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_RX = /^0x[0-9a-fA-F]{40}$/;

// Chains the source tool sent to /wallet/v2/pnl/details: Solana for a Solana address, these five for an 0x address.
export const EVM_CHAINS = ["bsc", "base", "ethereum", "robinhood", "monad"];
// Periods Birdeye accepts for `duration` ("duration should be a all/90d/30d/7d/24h").
export const DURATIONS = ["all", "90d", "30d", "7d", "24h"];
export const MAX_OFFSET = 10_000;

export class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = "InputError";
    this.status = 400;
  }
}

export function wallet(value) {
  const address = String(value || "").trim();
  if (!address) throw new InputError("Enter a wallet address: a Solana address, or an 0x address for EVM chains.");
  if (SOLANA_RX.test(address)) return { address, kind: "solana" };
  if (EVM_RX.test(address)) return { address, kind: "evm" };
  throw new InputError(`"${address.slice(0, 48)}" is not a Solana or 0x wallet address.`);
}

export function chain(value, kind) {
  const name = String(value || (kind === "solana" ? "solana" : "")).trim().toLowerCase();
  if (kind === "solana") {
    if (name !== "solana") throw new InputError(`A Solana address has PnL on Solana only, not on "${name.slice(0, 20)}".`);
    return name;
  }
  if (!EVM_CHAINS.includes(name)) throw new InputError(`For an 0x wallet, pick one of: ${EVM_CHAINS.join(", ")}.`);
  return name;
}

export function duration(value) {
  const period = String(value || "all").trim().toLowerCase();
  if (!DURATIONS.includes(period)) throw new InputError(`Period must be one of: ${DURATIONS.join(", ")}.`);
  return period;
}

export function offset(value) {
  if (value === undefined || value === null || value === "") return 0;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || number >= MAX_OFFSET) throw new InputError(`Offset must be a whole number from 0 to ${MAX_OFFSET - 1}.`);
  return number;
}
